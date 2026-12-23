# ResearchQ

[Ranat Das Prangon](https://orcid.org/0009-0001-5593-8384)<sup>1</sup> · [Istiaque Ahmed](https://orcid.org/0000-0002-3112-6568)<sup>2</sup> · [Souvik Mandol](https://orcid.org/0009-0009-0159-9899)<sup>1</sup>

<sup>1</sup> Bangladesh University of Engineering and Technology (BUET), Bangladesh · <sup>2</sup> Osaka Metropolitan University, Japan

**AI-powered, self-hosted systematic literature review platform.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status](https://img.shields.io/badge/status-alpha-orange.svg)](#project-status)
[![DOI](docs/assets/zenodo-doi.svg)](https://doi.org/10.5281/zenodo.19675611)

ResearchQ turns months of manual paper screening into days of structured, reproducible, AI-assisted research. It combines the [OpenAlex](https://openalex.org/) academic graph (250M+ papers) with the AI model of your choice to automate the tedious parts of a systematic literature review (discovery, screening, metadata extraction, and synthesis) while keeping the researcher in full control of every decision.

Every search is logged. Every inclusion decision is recorded. Every AI extraction is traceable. The tool is built around 18 peer-reviewed review methodologies (PRISMA, Cochrane, Kitchenham, JBI, GRADE, and others) and exports everything in the formats journals actually require: BibTeX, CSV, DOCX, Markdown, JSON.

**AI is optional.** Searching, screening by keyboard, downloading PDFs, comparing papers and exporting all work without any key. Add one for Claude, Gemini or OpenAI when you want help.

It runs entirely on your own machine (SQLite + Node.js) or, if you prefer, on your own Postgres. No SaaS, no vendor lock-in. Your review stays on your disk; only with AI on are your project description and the papers' titles and abstracts sent to the provider you choose.

> See [FEATURE-DESCRIPTION.md](FEATURE-DESCRIPTION.md) for the full feature pitch.

---

## Quick start

### 1. Install and run

```bash
git clone https://github.com/ErenDexter/ResearchQ.git
cd ResearchQ
pnpm install
pnpm dev
```

Open http://localhost:5173. There is nothing to configure: the SQLite database is created in `data/` on first start and updates itself after every upgrade. Postgres is optional (see [Installation](#installation)).

### 2. Add keys (optional)

On **Settings**, add a key for an AI provider (Claude, Gemini, OpenAI or Vercel AI Gateway) if you want AI to draft your setup and screen papers, and a free [OpenAlex key](https://openalex.org/settings/api) for a larger daily allowance and PDF downloads. With AI on, set a limit on the **Spending** page first.

### 3. Set up a project

Click **New project** (the first start opens it for you) and describe your review in a few sentences: the topic, what belongs and what doesn't.

- **With AI:** *Set up with …* drafts the inclusion and exclusion criteria, the dimensions to compare papers by, keywords, and a search plan in which every search is counted on OpenAlex. It takes a minute or two.
- **Without AI:** create the project, then write the criteria under **Project setup**.
- **From a protocol file:** choose *Or start from a protocol file* to repeat a review someone shared. It brings their criteria, dimensions and searches.

### 4. Build the search plan

Open **Search plan**.

1. Check the drafted searches, or add your own with *Add a search*. *Check on OpenAlex* shows how many papers a search matches before it runs. With AI on, *Suggest searches* proposes more.
2. Under **For every search**, choose the limits: open access only, titles and abstracts only, and who screens (the AI, you, or include everything).
3. Under **Then**, switch on *Follow reference lists* to finish with the papers your included papers have in common.
4. Check the criteria under **Project setup**: screening follows them.

### 5. Run it

Press **Run plan**. The searches run one after another in the background, even with the page closed, and the reference lists are followed at the end. You can pause and continue at any time. If a search fails or the spending cap is reached, the plan pauses, keeps everything it found, and continues from the same point when you press *Continue*.

### 6. Screen, download and report

- **Papers:** check the decisions. Sort by *AI least sure* to see the close calls first; single keys include (`I`) or exclude (`E`).
- **Corpus:** *Get PDFs* downloads the open-access copies, and *Save all as ZIP* gives you the PDFs with matching `papers.csv`, `papers.json` and `papers.bib`.
- **Search plan:** *Export protocol* saves every search with when it ran and what it found, for your methods section.

For more detail, see [docs/quickstart.md](docs/quickstart.md).

---

## Table of contents

- [Quick start](#quick-start)
- [Project status](#project-status)
- [Screenshots](#screenshots)
- [Deployment](#deployment)
- [Installation](#installation)
- [Configuration](#configuration)
- [Feature overview](#feature-overview)
- [Architecture](#architecture)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Citation](#citation)
- [License](#license)
- [Acknowledgments](#acknowledgments)

---

## Project status

ResearchQ is **alpha**. The core workflow (project setup → search plan → screening → extraction → review output) is feature-complete, but the tool has not yet undergone peer review and the API surface may change between minor versions until `1.0.0`. A JOSS submission is in preparation.

---

## Screenshots

### Dashboard

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dashboard-dark.png">
  <img alt="Dashboard" src="docs/assets/dashboard.png">
</picture>

The state of your review at a glance: papers found, included, still to screen, PDFs saved, and what to do next. Every page has a light and a dark theme, and works on a phone.

### A search plan you can repeat

![Search plan](docs/assets/search-plan.png)

When AI sets up a new project, it drafts the search plan along with the criteria, or you write the searches yourself. Each suggested search is counted on OpenAlex first, and ones that find too little or too much are revised, so the counts are there when you review the plan. The plan runs the searches one after another, then follows the reference lists of the papers you included. If you pause it, a search fails or the spending cap is reached, it pauses and keeps everything; *Continue* picks up where it stopped. Export it as a protocol file, with when each search ran and what it found, to report your method, share it, or start a new project from it.

### Powerful, multi-strategy article search

![Search strategies](docs/assets/powerful-article-search.png)

Search [OpenAlex](https://openalex.org/) by topic, journal, author or publisher, from a single paper's references or citations, or through the reference lists your papers have in common. Limit any search to open-access papers, so everything it finds can be read for free. Searches run in the background, can be stopped and continued, and survive restarts.

### Screening by keyboard, or with AI

![Screening papers](docs/assets/screening.png)

Read the abstract, press a key, and the next paper comes up. Or let Claude, Gemini or OpenAI decide by your criteria, then check the decisions it was least sure about. Filter the list by open access, by whether a free PDF is known, or by decision, and export exactly what you see.

### PDF corpus

![PDF corpus](docs/assets/corpus.png)

Download the open-access PDFs of your included papers in bulk, or one at a time from any list. Papers behind a paywall are left out and counted. When a PDF can't be fetched, ResearchQ says why, and you can add your own copy. Save everything as one ZIP, with lists that match each file to its paper.

### Cross-reference matrix

![Cross-reference matrix](docs/assets/cross-ref.png)

Your papers side by side, one row each: method, what was studied, region, field, and your project's own dimensions. AI can fill these in from the abstracts, or you write them yourself. Sort, filter, and export as CSV, BibTeX or JSON.

### Research intelligence

![Research intelligence](docs/assets/research-intelligence.png)

How keywords rise and fall over the years, who publishes most and on what, who writes together, and which papers may be duplicates. With AI on, it also points out gaps in your coverage and what to search for next.

### Guided literature review execution

![Literature review phase stepper](docs/assets/literature-review.png)

Apply any of the 18 built-in methodologies (PRISMA shown here, or Cochrane, Kitchenham, Arksey & O'Malley, JBI, GRADE, ENTREQ, and more). Each phase has a status, notes, and the outputs it calls for: PRISMA flow diagrams, data extraction matrices, GRADE evidence tables, narrative syntheses and 14 others. The ones that only count or list your own data are made without AI.

### Everything in Settings

![Settings](docs/assets/settings.png)

API keys, the AI provider and model, and the defaults for new searches are set in the app, not in a config file. Each key is tested when you save it, and only its last four characters are shown after that.

### What it costs, and a limit you can trust

![Spending](docs/assets/spending.png)

Every AI call is recorded in US dollars, by purpose, project and model, and each search shows what it cost. Set a cap for a day, a month or in total: ResearchQ checks before each call that the most it could cost still fits, and stops if it doesn't. Everything found so far is saved, and the search continues from there when you raise the cap.

---

## Deployment

### **Deploy to Diploi**

[![launch with diploi button](https://diploi.com/launch-big.svg)](https://diploi.com/launch/ErenDexter/ResearchQ)

1. **Launch the project**

Click the launch button above to create a new Diploi deployment.

2. **Add environment variables**

In Diploi, open your deployment page and go to **Options > SvelteKit > Environment**. Add any environment variables you need.

> **Set `AUTH_USERNAME` and `AUTH_PASSWORD`.** A Diploi deployment is reachable by anyone with its URL, and ResearchQ has no user accounts. With both variables set, the whole app asks for a login; without them, anyone can read your data, delete projects and spend your LLM quota.

3. **Run the database migration**

Click **Connect +** in the SvelteKit section, then run the copied SSH command in your local terminal.

In the `/app` directory, run:

```bash
pnpm run db:push
```

After that, accept the db queries to be applied interactively in the terminal by selecting "Yes, I want to execute all statements". Run it again after each update, because new releases can add columns or indexes.

4. **Preview the deployment**

Open the provided preview URL from your Diploi deployment page.

For more information, please visit [diploi.com](https://diploi.com/)

---

## Installation

### Requirements

- **Node.js** ≥ 20.19 (required by Vite 7)
- **pnpm** ≥ 9 (or use `npm` / `yarn` with equivalent commands)
- A **build toolchain** for `better-sqlite3` native bindings:
  - macOS: Xcode command-line tools (`xcode-select --install`)
  - Linux: `build-essential` and `python3`
  - Windows: [windows-build-tools](https://github.com/felixrieseberg/windows-build-tools) or Visual Studio Build Tools
- Optional: a key for an AI provider (Claude, Gemini, OpenAI or Vercel AI Gateway)

Detailed install guide and troubleshooting: [docs/installation.md](docs/installation.md).

### Using Postgres instead of SQLite

SQLite is the default and works out of the box for local use. If you want to deploy ResearchQ as a shared service, set `DB_DIALECT=postgres` and point `DATABASE_URL` at your Postgres instance. Then run `pnpm db:push:pg` to apply the schema. See [docs/configuration.md](docs/configuration.md) for details.

### Upgrading

After pulling a new version, run `pnpm install`. SQLite databases are updated on the next start, and existing data is kept. On Postgres, also run `pnpm db:push:pg`.

---

## Configuration

API keys, the AI provider and model, reference following and download sources are set on the **Settings** page. Environment variables cover the rest:

| Variable | Purpose | Default |
|---|---|---|
| `DB_DIALECT` | `sqlite` or `postgres` | `sqlite` |
| `DATABASE_URL` | SQLite file path, or Postgres connection string | `./data/researchq.db` |
| `PAPERS_DIR` | Folder for downloaded PDFs | `./data/papers` |
| `PRICE_LIST` | `off` to never fetch current model prices | on |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | Login for the whole app. Set both if others can reach it. | none |

Keys in an existing `.env` keep working until you save one in Settings. Details: [docs/configuration.md](docs/configuration.md).

---

## Feature overview

| Capability | What it does |
|---|---|
| **Guided project setup** | Describe your review in plain language. AI drafts keywords, criteria, dimensions and a plan of searches counted on OpenAlex, or you write them yourself. |
| **Many ways to search** | Topic, journal, author, publisher, one paper's references or citations. All over OpenAlex, all logged. |
| **Open access only** | Limit any kind of search to papers that are free to read, or make that the default. Filter your papers by open access, by whether a free PDF is known, or by paywall. |
| **Search plans** | Every search a review needs, run in order and then followed through the reference lists. AI drafts and suggests searches, each checked on OpenAlex before you run it. Import and export them as protocol files, with what each search found. |
| **Recursive search** | Optionally follow reference lists for several rounds. Papers that more of yours point to are added first. |
| **Screening, with or without AI** | Screen by keyboard, or let Claude, Gemini or OpenAI decide by your criteria. Every decision records who made it and can be changed. |
| **PDF corpus** | Download open-access PDFs one at a time, by selection or all at once, from OpenAlex, open-access links and Unpaywall. Add your own, and save everything as a ZIP with matching paper lists. |
| **Metadata extraction** | With AI on: summary, method, population, region, field, keywords and your own dimensions, read from each included paper's title and abstract. |
| **Cross-reference matrix** | Sortable, filterable, exportable comparison table across all papers. |
| **18 review methodologies** | PRISMA, PRISMA-ScR, Cochrane, Kitchenham, Arksey & O'Malley, JBI, PICO/PICOS/PICOT, SPIDER, ENTREQ, Meta-ethnography, GRADE, CASP, Newcastle-Ottawa, SANRA, Whittemore & Knafl, PROSPERO, SLURP, Mapping Studies, plus custom. |
| **18 review outputs** | PRISMA flow diagrams, data-extraction matrices, GRADE evidence tables, narrative syntheses, coding frameworks, and more. Seven are made from your data alone; AI drafts the others. |
| **Research intelligence** | Prolific authors, co-authorship networks, keyword trends, AI-driven gap analysis, duplicate detection. |
| **Work that isn't lost** | Searches and downloads continue after a restart. If AI fails halfway, the papers are kept and you can finish without it. |
| **Spending in US dollars, with a cap** | See what AI and OpenAlex cost as it happens, and set the most you want to spend. Work stops before the cap is passed, keeps its results, and can continue later. |
| **Settings in the app** | Keys, models, search defaults and download sources, with no file to edit. |
| **Quick to get around** | `Ctrl K` (`⌘ K` on a Mac) jumps to any page or project, and finds papers by title. Light and dark themes, and phone layouts. |
| **Export** | BibTeX, CSV, JSON, Markdown, DOCX. |

Full feature tour: [FEATURE-DESCRIPTION.md](FEATURE-DESCRIPTION.md).

---

## Architecture

ResearchQ is a SvelteKit app with a clean server-side module boundary. The browser is a thin client: all AI calls, database access, and OpenAlex requests happen server-side.

```
src/
├── lib/
│   ├── server/
│   │   ├── db/                  # Dialect-agnostic schema + client
│   │   │   ├── schema.sqlite.ts # SQLite tables
│   │   │   ├── schema.pg.ts     # Postgres tables
│   │   │   ├── schema.ts        # Runtime shim (picks via DB_DIALECT)
│   │   │   ├── index.ts         # Drizzle client (dual-driver)
│   │   │   └── seed-methodologies.ts
│   │   ├── settings.ts          # Settings page values, with .env as fallback
│   │   ├── llm.ts               # The one place that calls an AI provider
│   │   ├── gemini.ts            # Relevance, extraction, classification (any provider)
│   │   ├── spending.ts          # What every call costs, and the cap
│   │   ├── prices.ts            # What each AI model costs
│   │   ├── openalex.ts          # OpenAlex API adapter
│   │   ├── project-setup.ts     # AI project wizard
│   │   ├── literature-review.ts # Review-output generators
│   │   ├── research-intelligence.ts # Gap analysis, networks, trends
│   │   ├── project-context.ts   # Per-project prompt context
│   │   ├── prompts.ts           # All AI prompts (single source)
│   │   ├── jobs.ts              # Resumable search pipeline
│   │   ├── search-plan.ts       # Plans: searches run in order, then reference following
│   │   ├── plan-suggestions.ts  # AI-suggested searches, counted on OpenAlex
│   │   ├── protocol.ts          # Protocol files: import and export
│   │   ├── follow-references.ts # Recursive search through reference lists
│   │   ├── job-queue.ts         # Sequential job queue + restart recovery
│   │   ├── download-queue.ts    # Background PDF downloads
│   │   ├── fetch-pdf.ts         # Safe download of one PDF
│   │   ├── paper-library.ts     # PDFs on disk
│   │   ├── export.ts            # BibTeX / CSV / JSON
│   │   └── docx-export.ts       # DOCX rendering
│   ├── review-output.ts         # Shared rendering of review outputs (UI + exports)
│   ├── screening.ts             # Screening decision labels + provenance
│   └── components/ui/           # Svelte 5 UI primitives
└── routes/                      # SvelteKit pages + API routes
```

Deep dive: [docs/architecture.md](docs/architecture.md).

---

## Documentation

| Doc | Who it's for |
|---|---|
| [docs/installation.md](docs/installation.md) | First-time install + troubleshooting |
| [docs/quickstart.md](docs/quickstart.md) | Step-by-step first-project walkthrough |
| [docs/methodologies.md](docs/methodologies.md) | Reference for all 18 built-in review methodologies |
| [docs/architecture.md](docs/architecture.md) | Server module map + data flow |
| [docs/configuration.md](docs/configuration.md) | Env vars, LLM/provider tradeoffs, model selection |
| [docs/faq.md](docs/faq.md) | Privacy, cost, rate limits, common issues |

---

## Contributing

Contributions are welcome: bug reports, feature ideas, docs, and code.

- Report a bug: [open an issue](../../issues/new?template=bug_report.md)
- Propose a feature: [open a feature request](../../issues/new?template=feature_request.md)
- Ask a question: [start a discussion](../../discussions)
- Send a fix: see [CONTRIBUTING.md](CONTRIBUTING.md)

All project participants are expected to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Citation

If ResearchQ helps your research, please cite it. Machine-readable metadata is in [CITATION.cff](CITATION.cff); the archived release is on Zenodo at [10.5281/zenodo.19675611](https://doi.org/10.5281/zenodo.19675611).

```bibtex
@software{researchq_2026,
  author  = {Das Prangon, Ranat and Ahmed, Istiaque and Mandol, Souvik},
  title   = {ResearchQ: AI-powered, self-hosted systematic literature review platform},
  year    = {2026},
  url     = {https://github.com/ErenDexter/ResearchQ},
  doi     = {10.5281/zenodo.19675611},
  license = {MIT}
}
```

A companion paper is in preparation for the [Journal of Open Source Software](https://joss.theoj.org/). Once published, the JOSS DOI will be added here and in `CITATION.cff` as the preferred citation.

---

## License

[MIT](LICENSE) © 2026 [Ranat Das Prangon](https://orcid.org/0009-0001-5593-8384), [Istiaque Ahmed](https://orcid.org/0000-0002-3112-6568), [Souvik Mandol](https://orcid.org/0009-0009-0159-9899)

---

## Acknowledgments

ResearchQ is built on the shoulders of:

- [**OpenAlex**](https://openalex.org/): the open academic graph that makes multi-source discovery possible.
- [**Claude**](https://platform.claude.com/), [**Google Gemini**](https://ai.google.dev/) and [**OpenAI**](https://platform.openai.com/): the language models you can choose from for screening, extraction and drafting.
- [**Unpaywall**](https://unpaywall.org/): a second source of open-access copies.
- [**Inter**](https://rsms.me/inter/): the typeface, under the [SIL Open Font License](static/fonts/Inter-LICENSE.txt).
- [**Vercel AI Gateway**](https://vercel.com/ai-gateway): lowers the barrier to getting a working LLM key.
- [**SvelteKit**](https://kit.svelte.dev/), [**Drizzle ORM**](https://orm.drizzle.team/), [**better-sqlite3**](https://github.com/WiseLibs/better-sqlite3), [**bits-ui**](https://bits-ui.com/), [**Lucide**](https://lucide.dev/).

### AI usage disclosure

Generative AI is a core runtime feature of ResearchQ (relevance screening, metadata extraction, synthesis output generation) and is disclosed in the [paper.md](paper.md) AI usage section per JOSS 2026 guidelines. All AI-generated outputs are traceable to the prompts in [src/lib/server/prompts.ts](src/lib/server/prompts.ts) and are always reviewable and overridable by the user.
