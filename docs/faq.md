# FAQ

Quick answers to questions that come up often. If yours isn't here, search [existing issues](../../../issues) or open a [discussion](../../../discussions).

---

## Privacy and data handling

### Where does my data live?

With the default SQLite configuration, **everything stays on your machine**. The database file is at `./data/researchq.db` (or wherever `DATABASE_URL` points). Paper titles, abstracts, AI-generated summaries, screening decisions, extracted metadata — all local. Downloaded PDFs are in `./data/papers` (or `PAPERS_DIR`), and API keys you save in Settings are in the database.

### What gets sent to third-party services?

1. **OpenAlex**: your search queries, and your contact email if you set one. Not your criteria, decisions or AI outputs.
2. **Publishers, repositories and Unpaywall**, only when you download PDFs: the request for that paper, and for Unpaywall your contact email.
3. **Your AI provider**, only if you turn AI on: your project's description and criteria, with the titles and abstracts being screened. PDFs are not sent. Each provider has its own policy; some free tiers use requests to improve their models.

4. **Vercel**, once a day while AI is on: a request for its public list of model prices. It contains nothing about you or your project, and `PRICE_LIST=off` turns it off.

With AI off, nothing goes to an AI provider and everything else keeps working.

### Can I run without any internet connection?

Partially. OpenAlex requires internet for discovery. AI needs internet too. The rest of the tool (cross-reference matrix, exports, methodology outputs that don't call the LLM, all the UI) works fully offline once data is in the local database.

### Is my paper data shared across projects?

No. Each project has its own scoped data. Papers, keywords, dimensions, and review outputs are all linked to a `projectId` and filtered at every query.

---

## Costs

### How much does the LLM cost to run?

Measured with the default model (`gemini-3.1-flash-lite`, paid tier, October 2026 prices):

- **Project setup** (keywords + dimensions + criteria): 1 call per project, well under a cent.
- **A search**: screening is batched 15 papers per call, and each relevant paper then takes 2 calls (metadata extraction + framework classification). A 17-paper search with 8 relevant papers used 20 calls and cost about $0.01 — roughly $0.25–0.50 per 1,000 papers found, depending on how many are relevant.
- **Synthesis outputs**: 1 call per generated output (narrative summary, GRADE table, etc.) — about a tenth of a cent each for a small review, rising with the number of included studies (capped at 30–50 studies per output).

Actual costs depend on model choice and token counts. Both Vercel AI Gateway and Google AI Studio offer usable free tiers that cover most evaluation use.

### How do I see and limit what I spend?

Open **Spending**. It shows every cost in US dollars, by purpose, project and model, and the sidebar keeps the running total in view. Set a cap there for a day, a month or in total. See [configuration.md](configuration.md#the-spending-page) for how it works.

### What happens when the cap is reached?

The running search stops before the call that could go over it, and AI searches behind it don't start. Papers, decisions and details saved so far stay. Searching without AI, screening by hand and free downloads keep working. Raise the cap and press **Continue** to go on from the same place.

### Why did it stop a little before the cap?

Because it checks the most the next call could cost, not the usual amount. That is what keeps spending under the cap. The gap is at most a few cents with the default models, and larger with expensive ones.

### My provider shows a different amount. Why?

ResearchQ counts only its own calls, at the prices listed on the Spending page. Differences come from other programs using the same key, free plans or discounts (set your own price), taxes, and answers lost on the way, which are counted at their highest possible cost.

### Is there a free way to try this?

Yes. Searching and screening by hand need no key at all. Open-access PDFs are free, and a free OpenAlex account also covers about 100 of OpenAlex's own PDF copies a day. Gemini and Vercel AI Gateway have had free tiers that cover a first small review.

---

## PDFs

### Why couldn't a PDF be downloaded?

**Corpus → Couldn't get** gives the reason for each paper. The usual ones:

- **OpenAlex has it, but there is no key.** Add a free key in Settings and try again. This fixes most failures.
- **The publisher's site blocks automatic downloads.** Open the paper yourself, save the PDF, and add it to the paper in ResearchQ.
- **No open-access copy is known.** ResearchQ never goes around a paywall. If you have access, add the PDF yourself.
- **Today's OpenAlex allowance is used up.** It resets at midnight UTC.

### How do I work only with papers I can download?

- **When searching:** tick **Open access only**, for any kind of search. To have it ticked every time, turn on **Only find open-access papers** in Settings.
- **In Papers:** choose **Open access** in the access filter. Exports, bulk actions and AI screening then cover those papers only.

Open access doesn't always mean a PDF: some papers are free only as a web page, and for some OpenAlex knows no direct link. **Open, with a PDF** lists those with a known PDF. Papers added before ResearchQ recorded access have none noted, and appear only under **Any access**.

Batch downloads leave closed-access papers out. You can still ask for one with **Look for a PDF anyway** in its menu, or add a PDF you have.

### May I share the PDFs?

That depends on each paper's licence, shown in Corpus and in the exported lists. Being free to read does not always mean being free to redistribute.

### What does "linked to at least 2 papers" mean?

When following reference lists, a paper is added only if at least that many of your papers cite it (or are cited by it). A higher number keeps the search on topic; a lower one casts a wider net.

---

## Search pipeline

### Why did my search return fewer results than OpenAlex's web UI shows?

A few common reasons:

1. You set `max_results` too low. Bump it and re-run.
2. Your date range filter excluded many results. Remove it or widen it.
3. OpenAlex's web UI uses slightly different default filters. The tool logs every actual request URL; check the server logs to see the exact query.
4. You have relevance filtering on, so many papers were fetched but screened out. Check the "relevant / total" counts on the Jobs page.

### Can I resume a search that got interrupted?

Yes. Every search runs in checkpointed steps. After a server restart it continues by itself. If something else stops it, such as a rejected AI key, the papers found so far are kept and the search offers **Continue**, plus **Finish without AI** if AI was the problem. You can also stop a search yourself and continue it later.

For **database** strategies (publisher-scoped), running the same search again also picks up from the last saved OpenAlex cursor. For other strategies, re-running re-fetches from the top, but papers already in the project are recognised by OpenAlex ID, so nothing is duplicated. (Each project keeps its own copy, so the same paper can appear in several projects.)

### How do I report my searches in a paper?

Use a **Search plan**. *Export protocol* gives a JSON file with every search string, its limits, the date it ran, how many papers OpenAlex returned, how many were new to the project, and how many were included, plus the reference-following rounds and totals. A paper two searches find is counted for the first, so the "new" figures can be added up without counting anything twice. Anyone can start a new project from the file to repeat your searches.

### Can I change a search in the plan after it ran?

Yes. Renaming it or changing its note keeps its results. Changing what it looks for (the terms, the limit or the dates) makes it run again the next time the plan runs; the papers it found before stay in the project. Changes to the settings under **For every search** apply to searches that haven't run yet. If the plan follows reference lists, adding a search after it finished follows them again at the end, so the new papers count too.

### The AI marked a paper as "not relevant" but I disagree. What do I do?

Open the paper (**Papers** page → click a row) and use **Include** / **Exclude** at the top. Your decision is persisted, recorded as a *manual* decision, and used downstream (cross-reference matrix, exports, methodology outputs).

### What do "Kept by default" and "Not screened" mean?

Every screening decision records who made it. **AI screening** is the model's call. **Kept by default** means the model's answer for that paper was unusable, so the paper was included rather than silently dropped — the Papers page flags these with *Verify*. **Kept without AI screening** means AI filtering was switched off for that search. **Not screened** papers have no decision yet; they are shown separately (never counted as excluded) in the PRISMA flow and study-selection table.

If the AI is consistently wrong in the same direction, improve the project's **relevance definition** in `/projects/<id>/settings`. The new definition applies to future screening calls. Past decisions are not re-run automatically, but you can trigger a re-screen from the Jobs page if you need to.

### Why are my AI outputs inconsistent between runs?

LLMs are non-deterministic. The same prompt with the same input can produce slightly different wording. For reproducible scientific work:

- The **extracted metadata** is stored at extraction time — it doesn't change on re-read.
- The **synthesis outputs** can be re-generated; the tool versions them with timestamps.
- If you need byte-identical reproducibility, pin your `LLM` env var to a specific model version and keep the prompts in [src/lib/server/prompts.ts](../src/lib/server/prompts.ts) unchanged.

---

## Methodologies and reviews

### Which methodology should I use?

Depends on your field and research question. See the decision table at the top of [methodologies.md](methodologies.md).

### My methodology isn't on the list. Can I still use the tool?

Yes — create a **Custom** methodology from the Literature Review page. You define your own phases and expected outputs. See [methodologies.md](methodologies.md#custom-methodology).

### Can I use multiple methodologies on the same project?

Yes. A project can have multiple reviews, each running a different methodology against the same underlying paper corpus. Useful when you're doing a scoping review that becomes the basis for a follow-up systematic review.

### How do I export a PRISMA flow diagram?

Apply PRISMA to your project, step through to the Reporting phase (or generate earlier), click **Generate** next to "PRISMA Flow Diagram". The numbers come directly from your search-job history — no manual counting.

---

## Performance

### Why is the first AI call slow?

Cold-start latency on the LLM provider side. Subsequent calls are faster.

### Can I make searches faster?

A few tricks:

- Use a **flash-lite** model (the default) rather than a pro model for relevance screening — it is fast enough and good enough for most domains.
- Add a free OpenAlex key in Settings.
- For exploratory work, set `max_results=25–50`; expand to hundreds once you've validated the query.
- Turn off relevance filtering on the search form if you want to store everything and filter later.

### The dev server is slow to restart

Cold `pnpm dev` takes ~10–20 seconds on most machines. After that, Vite HMR should be ~1 second for code changes. If it's consistently slow, check that your `node_modules` isn't on a networked filesystem (slow) and that `.svelte-kit/` exists (first build generates it).

---

## Other

### Is there a hosted version I can try without installing?

Not yet. ResearchQ is alpha and intentionally self-hosted. If that changes, it'll be noted on the README.

### Can I use this for a journal-submission review?

Yes. The tool's outputs (PRISMA flow diagrams, cross-reference CSV/BibTeX, DOCX review bundle) are designed for submission. We recommend always manually reviewing AI-generated content before submission — the tool assists, it does not replace editorial judgment.

### How do I cite ResearchQ?

See [CITATION.cff](../CITATION.cff) and the Citation section in the [README](../README.md). A JOSS paper is in preparation; once published, the DOI will be the preferred citation.

### Where's the roadmap?

The [issues tab](../../../issues) is the roadmap. Features labeled `planned` are coming; `help wanted` are open for contributors. Big-picture direction is discussed in [GitHub Discussions](../../../discussions).
