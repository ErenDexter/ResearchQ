# Architecture

A reader who wants to contribute to ResearchQ or understand *why* the code is shaped the way it is should read this document. It's about 10 minutes.

---

## Big picture

ResearchQ is a [SvelteKit](https://kit.svelte.dev/) application with a Node.js adapter. The browser is a thin client: all AI calls, database access, and OpenAlex requests happen on the server. There is no separate backend service — SvelteKit's `+server.ts` files are the API layer and the `+page.svelte` files are the UI. This keeps the stack small (one language, one framework, one process) and makes the tool trivial to self-host.

```
 ┌──────────────────────────────────┐
 │           Browser (UI)           │
 │        Svelte 5 components       │
 └──────────────┬───────────────────┘
                │ fetch
 ┌──────────────▼───────────────────┐
 │   SvelteKit server routes (API)  │
 │        src/routes/api/**         │
 └──────┬──────────┬────────────────┘
        │          │
        │          │  calls into
        ▼          ▼
 ┌──────────┐  ┌─────────────────────────────┐
 │ OpenAlex │  │   Server modules            │
 │ (HTTP)   │  │   src/lib/server/*          │
 └──────────┘  │                             │
               │   db/  • llm.ts             │
               │   gemini.ts                 │
               │   openalex.ts               │
               │   project-setup.ts          │
               │   literature-review.ts      │
               │   research-intelligence.ts  │
               │   prompts.ts • export.ts    │
               └────────┬────────────────────┘
                        │
                        ▼
               ┌────────────────────┐
               │ SQLite OR Postgres │
               │ (via Drizzle ORM)  │
               └────────────────────┘
```

Everything server-side is under `src/lib/server/`. The module boundaries are deliberate — each module has one concern and minimal dependencies on the others.

---

## Server modules

### `db/` — dialect-agnostic data layer

Three files form the schema system:

- **`schema.sqlite.ts`** — tables under `drizzle-orm/sqlite-core` (`sqliteTable`, `integer({ mode: 'boolean' })`, `real`, ISO-8601 timestamps with `CURRENT_TIMESTAMP` defaults).
- **`schema.pg.ts`** — the same tables under `drizzle-orm/pg-core` (`pgTable`, `boolean`, `doublePrecision`, `now()::text` timestamps).
- **`schema.ts`** — a runtime shim that picks one based on `DB_DIALECT` and re-exports every table name.

The runtime client is in **`index.ts`**. It instantiates either a `better-sqlite3` drizzle client (default) or a `postgres-js` drizzle client. SQLite mode enables WAL and foreign-key pragmas and auto-creates the data directory. The exported `db` is typed as the SQLite flavor so call sites get query-builder inference; at runtime the dialect is transparent.

**`sync-schema.ts`** runs when the SQLite client opens. It adds missing tables, columns and indexes and never removes anything, so fresh installs and upgrades need no separate step. Postgres uses `pnpm db:push:pg`.

The remaining file in this folder, **`seed-methodologies.ts`**, is the single source of truth for the 18 built-in review methodologies.

### `settings.ts` — installation-wide settings

Reads and writes the `app_settings` table behind the Settings page, with environment variables as a fallback. Secrets never leave the server: `getSettingsView()` returns only whether a key is set and its last four characters. `getCapabilities()` tells the interface what this installation can do.

### `llm.ts` — the one place that calls an AI provider

`getModel()` returns a Vercel AI SDK model for the configured provider (Claude, Gemini, OpenAI or Vercel AI Gateway). With none configured it throws `AiNotConfiguredError`, which routes turn into a 409 with a plain explanation. Code that can work without AI asks `isAiAvailable()` first. `describeAiError()` turns provider errors into a sentence that says what to do.

Every model made here is wrapped by `metered()`, which holds and records the cost of each attempt, automatic retries included. Don't create models anywhere else: their calls would escape the spending cap.

### `spending.ts`, `prices.ts`, `openalex-allowance.ts` — money

Every call that can cost something is a row in `api_usage`, in whole millionths of a dollar. Before the call, the row is a **hold** for the most it can cost (a safe overestimate of the prompt, plus the longest answer allowed by `AI_PURPOSES`). Afterwards it becomes the real cost, or is removed if the provider answered with an error. Holds are claimed one at a time, so parallel calls can't share the last of the cap. A call that would fit once others finish waits for them.

If there is no room, `hold()` throws `SpendingCapError` and the call is never made. `jobs.ts` turns that into status `stopped` with `stopReason: 'cap'`; routes answer 409. Holds left by a crash are counted in full at the next start and marked as estimates.

`spendingFor({ projectId, jobId }, run)` says who is spending, through async context, so callers in between don't pass it along. `prices.ts` finds a model's price: one a person typed in, else the higher of the built-in table and the daily price list. Update the table from the providers' price pages when cutting a release. `openalex-allowance.ts` tells free OpenAlex calls from ones that draw on prepaid credit.

### `gemini.ts` — four AI tasks

Exports four functions, each using `getModel()`:

- `filterRelevance(papers, ctx)` — batched binary classification with confidence score.
- `extractMetadata(paper, ctx)` — per-paper structured extraction (summary, methodology, population, region, platform, keywords).
- `classifyAnalysisFramework(paper, ctx)` — maps a paper onto the project's custom analysis dimensions.
- `evaluateKeywordRelevance(keywords, ctx)` — scores candidate keywords for inclusion in the project's seed list.

The `ctx: PromptContext` is built by `project-context.ts` from the project's relevance definition, criteria, and dimensions — so "relevance" always means *this project's* definition of relevance, not a generic classifier.

### `openalex.ts` — discovery adapter

Wraps the OpenAlex HTTP API. Throttled and dropped requests are retried. Without an API key it pages by number instead of by cursor, which OpenAlex only allows with a key. Search strategies:

- journal — all papers from a venue
- author — all papers by an author
- topic — keyword search across OpenAlex
- database — scoped to a single publisher (ACM, IEEE, Springer, etc.), **with cursor-resumable pagination**
- citation forward — papers citing a given paper
- citation backward — papers a given paper cites

Results are written first to the `job_works_cache` table (raw OpenAlex JSON), then processed by the rest of the pipeline. This separation means a failure in screening or extraction doesn't require re-fetching from OpenAlex.

### `project-setup.ts` — new-project wizard

Single function: `generateProjectSetup(name, description)`. Takes the user's domain description, returns the four artifacts reviewed on step 3 of the creation form: relevance definition, relevance criteria (relevant + not-relevant bullet lists), analysis dimensions, and keyword seeds.

### `literature-review.ts` — review-output generators

The largest server module. For each of the 18 review outputs ResearchQ can make, there is a generator — some are data-driven (SQL-aggregated counts, tables derived from extracted metadata), some are AI-synthesized (narrative summaries, coding frameworks), some are hybrid (GRADE evidence tables use extracted fields + AI to assign certainty ratings).

The registry of output types is in `OUTPUT_TYPE_REGISTRY` at the top of the file — adding a new output type is a matter of adding an entry to this registry and writing a generator.

### `research-intelligence.ts` — bird's-eye analytics

Gap analysis (AI-generated), prolific authors, co-authorship networks, keyword trends, duplicate detection via title similarity. These power the Intelligence page.

### `prompts.ts` — single source for all prompts

Every prompt string the tool uses lives here. This is an intentional design decision: it lets reviewers, users, and contributors audit the full AI surface without grepping through service code, and it makes prompt iteration a single-file concern.

### `project-context.ts`

Loads a `PromptContext` for a given project ID — the relevance definition, criteria, dimensions, and project description. Used by every `gemini.ts` function.

### `job-queue.ts` + `jobs.ts`

Searches run one at a time, in phases (search → store → filter → extract → keywords) tracked in `completedPhases` on `search_jobs`. A retry, a resume after a stop, and automatic recovery after a restart all continue from the last finished phase. Each AI result is written as soon as it arrives: reading a paper takes two calls, and `needs_dimensions` on `papers` marks those whose second call is still to do.

`screeningMode` decides what happens after storing: `ai`, `none` (papers wait for a person) or `include_all`. If AI is requested but not configured, the job finishes as `none` and says so in `notice`. Job type `ai_screening` runs the AI phases over papers already in the project.

### `follow-references.ts` — recursive search

Ranks papers outside the project by how many project papers they are linked to, and returns the best ones above a minimum. `jobs.ts` runs it as job type `follow_references`. Each round is its own job, created when the previous one finishes, so rounds are logged, resumable and can be stopped like any other search.

### `search-plan.ts`, `plan-suggestions.ts`, `protocol.ts` — search plans

A plan (`search_plans`, one per project) is an ordered list of searches (`search_steps`) plus settings shared by all of them, and optionally a final reference-following stage. Each step points at its latest job. Where a plan stands is never stored beside its jobs but read from them, so it survives crashes: after every job the queue calls `advancePlans()`, which is also run at start-up, and it starts whatever comes next. A stopped or failed job pauses the plan; *Continue* re-queues that same job, which resumes from its checkpoint. Changes go through one lock, so a request and the queue can't both start the next search. Before following reference lists, a plan waits while papers are unscreened, unless a person says go.

`plan-suggestions.ts` asks the AI for searches, counts each on OpenAlex (`countTopicMatches`), and sends those outside 20–5,000 matches, or that OpenAlex can't read, back once for revision. `protocol.ts` exports a project's criteria, dimensions, keywords and plan, with each search's last run, as a versioned JSON file, and imports such files into a new project or an existing plan. Every search in a file is checked before anything is saved.

### `download-queue.ts`, `fetch-pdf.ts`, `paper-library.ts` — full text

The queue is the `paper_files` table, so downloads survive restarts. Three workers try OpenAlex's copy, then open-access links, then Unpaywall. `fetch-pdf.ts` follows redirects itself so it can refuse private network addresses on every hop, limits the size, checks that the file is a PDF, and writes under a temporary name until the file is complete. Files are stored as `PAPERS_DIR/<project>/<year>_<author>_<title>_<id>.pdf`.

### `export.ts` + `docx-export.ts`

Converters: cross-reference records → CSV / BibTeX / JSON. `docx-export.ts` uses the `docx` library to build Word documents for the review-output bundle.

---

## Database schema (overview)

Twenty-five tables, grouped conceptually:

| Group | Tables |
|---|---|
| **Projects** | `projects`, `project_dimensions` |
| **Content** | `papers`, `authors`, `paper_authors`, `journals`, `paper_journals`, `keywords`, `paper_keywords`, `project_keywords` |
| **Search pipeline** | `search_jobs`, `search_cursors`, `job_works_cache`, `search_plans`, `search_steps` |
| **Full text** | `paper_files` |
| **Settings** | `app_settings` |
| **Spending** | `api_usage`, `model_prices` |
| **Analysis** | `analysis_tags` |
| **Review engine** | `review_methodologies`, `methodology_phases`, `project_reviews`, `review_phase_progress`, `review_outputs` |

All tables use text UUIDs for primary keys (generated application-side with `crypto.randomUUID()`). Foreign-key cascades are set on parent deletion — deleting a project cleans up its papers, dimensions, search jobs, and reviews.

Full schema: [src/lib/server/db/schema.sqlite.ts](../src/lib/server/db/schema.sqlite.ts).

---

## Data flow: a single search

Here's what happens when a user clicks **Search** on the Topic strategy:

1. The UI POSTs to `/api/jobs` with the strategy, query, and limits.
2. A `search_jobs` row is inserted with `status='pending'` and `completedPhases=[]`.
3. The job queue (`job-queue.ts`) picks up the job and `jobs.ts` runs it phase-by-phase:
   - **search** — `openalex.ts` queries OpenAlex, writes raw results to `job_works_cache`. Topic searches use the typed terms, or the project keywords when the query is empty.
   - **store** — for each cached work, create/find `papers`, `authors`, `journals` rows; link them. Papers are unique per project (`project_id` + `openalex_id`), so several projects can each hold the same work.
   - **filter** — batched call to `filterRelevance` in `gemini.ts`; sets `papers.isRelevant` and `papers.relevanceSource` (`ai`, `ai_fallback` when the model's output was unusable, `auto_include` when filtering was skipped; `manual` for later edits).
   - **extract** — for each relevant paper, calls `extractMetadata` and `classifyAnalysisFramework`; writes `analysis_tags`, then the summary last (a non-null summary marks the paper done).
   - **keywords** — calls `evaluateKeywordRelevance` on extracted keywords; adds accepted ones to `project_keywords`.
4. On success, `search_jobs.status='completed'`, `completedAt` set. On failure, `status='failed'` with `error` populated. API/network errors fail the job rather than guessing; retry resumes from the last completed phase and only processes unfinished papers.
5. The queue is in memory. At startup (`hooks.server.ts`), unfinished jobs and downloads are picked up again from their last checkpoint. A job interrupted more than three times is marked failed instead, in case it is what keeps stopping the server.

All LLM calls go through `generateStructured` in `llm.ts`, which uses schema-validated structured output (zod) and distinguishes malformed model output (handled per call site) from API failures (propagated).

The project selected in the sidebar is stored in a `currentProjectId` cookie. The root layout load resolves it (falling back to the newest active project) and exposes it to pages; API routes accept an explicit `projectId` and otherwise use the same cookie.

Every one of those steps is logged and persisted — which is what makes the review reproducible.

---

## Adding new things

| I want to add... | Where to look |
|---|---|
| A new review methodology | [src/lib/server/db/seed-methodologies.ts](../src/lib/server/db/seed-methodologies.ts) — append to `METHODOLOGIES` |
| A new review output type | [src/lib/server/literature-review.ts](../src/lib/server/literature-review.ts) — `OUTPUT_TYPE_REGISTRY` + generator fn |
| A new search strategy | [src/lib/server/openalex.ts](../src/lib/server/openalex.ts) — add a function, then a branch in [jobs.ts](../src/lib/server/jobs.ts) and an entry in `SEARCH_TYPES` in [search-jobs.ts](../src/lib/search-jobs.ts) |
| A new LLM provider | [src/lib/settings.ts](../src/lib/settings.ts) — add it to `AI_PROVIDERS` and `AI_PROVIDER_INFO`; then `createModel()` in [llm.ts](../src/lib/server/llm.ts) and `KEY_ENV` in [settings.ts](../src/lib/server/settings.ts) |
| A new analysis dimension for a specific project | UI: `/projects/<id>/settings` (no code changes — dimensions are per-project data) |
| A new column on an existing table | Update **both** [schema.sqlite.ts](../src/lib/server/db/schema.sqlite.ts) and [schema.pg.ts](../src/lib/server/db/schema.pg.ts) in lockstep, SQLite picks it up on the next start |
| A new AI prompt | [src/lib/server/prompts.ts](../src/lib/server/prompts.ts) |
