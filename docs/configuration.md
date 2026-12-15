# Configuration

Most things are set on the **Settings** page and stored in the database. Environment variables cover what the server needs before it starts, and still work as a fallback for keys.

---

## The Settings page

| Section | What it holds |
|---|---|
| **OpenAlex** | API key (free), a contact email, and whether new searches look for open-access papers only |
| **AI** | Provider, its API key, the model, and whether new searches are screened with AI |
| **Following reference lists** | Whether searches continue through reference lists by default, and how far |
| **PDF downloads** | Which sources are tried: OpenAlex's own copies, open-access links, Unpaywall |

Saving a key tests it with one small request. After that, the page only ever shows its last four characters.

**How keys are stored.** Keys are kept in ResearchQ's database, unencrypted, and are never sent to the browser. Protect the database file or server as you would a `.env` file. Anyone who can open ResearchQ can replace the keys and spend their quota, so set a login on any shared server (see [Access control](#access-control)).

### OpenAlex key

| | Without a key | With a free key |
|---|---|---|
| Daily allowance | $0.10, shared by your network | $1 |
| Results per search | First 10,000 | All |
| OpenAlex's PDF copies | No | $0.01 each, so about 100 a day for free |

Prices are OpenAlex's, as of December 2026. See [their pricing](https://help.openalex.org/access/pricing/).

### Contact email

Sent to OpenAlex and Unpaywall with each request. Unpaywall only answers requests that carry one, so without it that source is skipped.

### AI provider

AI is optional. When it is off, or has no key, searches finish normally and new papers wait for a person to screen them.

| Provider | Default model |
|---|---|
| Claude | `claude-haiku-5-5` |
| Gemini | `gemini-3.1-flash-lite` |
| OpenAI | `gpt-5.4-nano` |
| Vercel AI Gateway | `google/gemini-3.1-flash-lite` |

The defaults are the providers' small, inexpensive models, which suit screening. Use a larger one if screening makes too many wrong calls, or for drafting review sections. The model field suggests the models your key can use, and accepts any other name.

Each provider keeps its own key and model, so you can switch back and forth. Changing the model affects new calls only.

---

## The Spending page

Shows what AI and OpenAlex cost in US dollars, and holds the spending cap.

### The cap

Set an amount, and whether it counts each day, each month or everything so far. Days and months start at midnight UTC. There is no cap until you set one.

Before each call, ResearchQ works out the most that call could cost and only makes it if that fits under the cap. So spending stays below the cap, also when several papers are read at once, and work usually stops a little before it. How little depends on the model: at most a few cents with the default models, about 40 cents with Claude Opus 5.5, and more with the most expensive ones.

When the cap stops a search, what it found and every decision made so far are saved. Raise the cap and press **Continue**, or press **Finish without AI**. Nothing already paid for is done again.

A cap covers what ResearchQ spends. It doesn't know about other programs that use the same key, so for a limit on the whole account, set one with your provider too.

### Prices

Providers report tokens, not dollars, so ResearchQ multiplies them by the model's price. Prices come from the providers' own price pages, copied into each release, and from [Vercel's public price list](https://ai-gateway.vercel.sh/v1/models), fetched once a day. If the two disagree, the higher one counts. Vercel AI Gateway reports what it charged, and that figure is used as it is.

- **On a free plan?** Set the model's price to 0 on the Spending page.
- **A discount, or a model ResearchQ doesn't know?** Enter your own price. With a cap set, a model without a price isn't used, because the cap couldn't be kept.

Your provider's bill is what counts. It can differ a little, for example when a connection broke before an answer arrived: ResearchQ then counts the most that call could have cost, and says so.

### OpenAlex

Use inside OpenAlex's free daily allowance is shown but isn't spending, and the cap doesn't apply to it. Calls paid from credit you bought do count, and stop at the cap.

---

## Environment variables

Put them in `.env` for `pnpm dev`, or in the server's environment in production. See [.env.example](../.env.example).

| Variable | Purpose | Default |
|---|---|---|
| `DB_DIALECT` | `sqlite` or `postgres` | `sqlite` |
| `DATABASE_URL` | SQLite file path, or Postgres connection string | `./data/researchq.db` |
| `PAPERS_DIR` | Folder for downloaded PDFs | `./data/papers` |
| `AUTH_USERNAME`, `AUTH_PASSWORD` | Login for the whole app; both must be set | none |
| `BODY_SIZE_LIMIT` | Largest PDF you can add by hand, in production | `512K` (`pnpm start` sets `200M`) |
| `PRICE_LIST` | `off` to never fetch current model prices, for servers without internet access | on |
| `ALLOWED_HOSTS` | Extra hostnames for `pnpm dev`, comma-separated | none |

### Keys from the environment

Used only where nothing is saved on the Settings page: `OPENALEX_API_KEY`, `OPENALEX_EMAIL`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, `AI_GATEWAY_KEY`, `LLM_PROVIDER` (`anthropic`, `google`, `openai` or `gateway`) and `LLM` (the model).

---

## Database

**SQLite** (default) needs no setup. The file is created on first start, and new versions add their tables and columns by themselves. Nothing is ever dropped.

**Postgres** 14 or later suits shared servers. Set `DB_DIALECT=postgres` and `DATABASE_URL`, then run `pnpm db:push:pg` once, and again after every upgrade.

Moving a project between the two is not automatic, so choose before you start.

### Changing the schema during development

1. Edit both [schema.sqlite.ts](../src/lib/server/db/schema.sqlite.ts) and [schema.pg.ts](../src/lib/server/db/schema.pg.ts).
2. Added tables, columns and indexes reach SQLite on the next start. For renames, type changes or removals, run `pnpm db:push`.

---

## Access control

ResearchQ has no user accounts. With `AUTH_USERNAME` and `AUTH_PASSWORD` set, every page and API request asks for that login.

- **On your own computer:** leave them empty.
- **On anything others can reach:** set both. Without them, anyone with the address can read your data, delete projects and spend your AI and OpenAlex quota.
- Use HTTPS, because the login is only encoded, not encrypted.

For accounts per person, put ResearchQ behind an auth proxy such as oauth2-proxy, Caddy or Authelia.

---

## Example: shared server

```env
DB_DIALECT=postgres
DATABASE_URL=postgresql://user:password@db.example.com:5432/researchq?sslmode=require
PAPERS_DIR=/srv/researchq/papers
AUTH_USERNAME=team
AUTH_PASSWORD=a-long-random-password
BODY_SIZE_LIMIT=200M
```

Add the API keys on the Settings page once it is running.
