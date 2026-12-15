# Quick start

From a fresh install to a screened list of papers with their PDFs. Budget 10–15 minutes.

**Prerequisite:** ResearchQ is running. If not, see [installation.md](installation.md) first.

No API keys are needed to start. Two are worth adding when you get serious, both on the **Settings** page. If you turn on AI, set a limit on the **Spending** page first:

| Key | What it adds |
|---|---|
| [OpenAlex](https://openalex.org/settings/api) (free) | Ten times the daily search allowance, and the PDFs OpenAlex holds |
| An AI provider: [Claude](https://platform.claude.com/settings/keys), [Gemini](https://aistudio.google.com/apikey), [OpenAI](https://platform.openai.com/api-keys) or [Vercel AI Gateway](https://vercel.com/ai-gateway) | AI screening, details read from abstracts, drafted review sections |

---

## 1. Create a project

The first start opens **Welcome to ResearchQ**. Give the project a name and describe it in a few sentences: the topic, what belongs, and what doesn't.

- **With AI:** *Set up with …* drafts keywords, include and exclude rules, dimensions to compare papers by, and a search plan with each search counted on OpenAlex. It takes a minute or two and opens the plan. Check the searches there and the rules under **Project setup** before you run anything.
- **Without AI:** add a few keywords yourself. You can write the rules later under **Project setup**.
- **From a protocol file:** if someone shared their search plan, choose the file under *Or start from a protocol file*. The new project gets its criteria, dimensions, keywords and searches.

---

## 2. Plan your searches

A review usually needs several searches. Open **Search plan** and write each one down: a name, the search terms, and the most papers to keep. *Check on OpenAlex* says how many papers match before anything runs.

With AI on, a new project already has searches drafted this way, and *Suggest searches* asks for more from your description and criteria. ResearchQ counts each one on OpenAlex and sends any that find too little or too much back to be revised once. Nothing is added until you choose.

Under **For every search**, choose open access only, titles and abstracts only, and who screens. Under **Then**, switch on *Follow reference lists* to finish with the papers your included ones have in common.

*Run plan* runs the searches one after another in the background. A paper two searches find counts for the first. When a search stops because you paused, it failed or the spending cap was reached, the plan pauses and keeps everything; *Continue* picks up that same search where it stopped. If you screen papers yourself, the plan waits for you before it follows reference lists.

*Export protocol* saves the plan with the criteria and dimensions as a JSON file, including when each search ran and what it found. Keep it with your methods section, share it, or start a new project from it.

---

## 3. Or search once

Open **Search** and choose how to search:

| Way to search | Use it when |
|---|---|
| Topic | You are exploring. `AND`, `OR`, `"quotes"` and `(brackets)` work. |
| Journal | You know which journals matter |
| Author | You know who works on it |
| Publisher | Your method asks for searches per database (Elsevier, IEEE, MDPI…) |
| References of one paper | You have a key paper and want what it builds on |
| Papers citing one paper | You have a key paper and want what came after |
| Reference lists | You have some papers and want the ones they have in common |

The two "one paper" searches accept a DOI or an OpenAlex ID.

Then choose:

- **Open access only:** skip papers behind a paywall, whose PDFs can't be downloaded.
- **Screening:** the AI decides, you decide, or everything is included.
- **Follow reference lists:** when the search finishes, continue through its papers' reference lists for as many rounds as you set. Papers that more of yours point to are added first.

Searches run one at a time in the background. You can stop one and continue it later; what it found is kept. After a server restart they continue by themselves.

---

## 4. Screen

Open **Papers → To screen**. Each paper shows its abstract, and single keys do the work:

| Key | Does |
|---|---|
| `J` / `K` | Next / previous paper |
| `I` / `E` | Include / exclude |
| `X` | Select, to act on several at once |
| `D` | Get the PDF |
| `O` | Open the paper |

You can change any decision, including the AI's. Sort by **AI least sure** to check the close calls first. Every decision records who made it.

---

## 5. Get the PDFs

- **One paper:** *Get PDF* next to it.
- **Several:** select them, then *Get PDFs*.
- **All of them:** open **Corpus**, choose which papers, and *Get PDFs*.

Only freely available copies are downloaded. When one can't be fetched, Corpus says why, and you can add a PDF you have access to yourself.

*Save all as ZIP* gives you every PDF plus `papers.json`, `papers.csv` and `papers.bib`, which match each file to its paper.

---

## 6. Compare and write

- **Matrix** puts your papers side by side and exports to CSV, BibTeX and JSON.
- **Analysis** and **Intelligence** show years, dimensions, authors, trends and possible duplicates.
- **Literature review** walks you through a method such as PRISMA and makes the tables and drafts each step calls for. Tables built from your own data work without AI.

---

## More

- [configuration.md](configuration.md): keys, models, downloads, environment variables
- [methodologies.md](methodologies.md): the 18 built-in review methods
- [architecture.md](architecture.md): how it works inside
- [faq.md](faq.md): privacy, cost and limits
