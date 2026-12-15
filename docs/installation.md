# Installation

This guide walks through a fresh install of ResearchQ on macOS, Linux, and Windows. Most users should follow the **Default: local SQLite** path — it's zero-configuration and keeps all your data on your own machine.

---

## Requirements

| Component | Minimum | Notes |
|---|---|---|
| Node.js | ≥ 20.19 (LTS) | Check with `node -v` — Vite 7 needs 20.19+ |
| pnpm | ≥ 9 | Or use `npm` / `yarn` with equivalent commands |
| Build toolchain | C/C++ compiler + Python 3 | Needed for `better-sqlite3` native compilation |
| AI provider key | Optional | Claude, Gemini, OpenAI or Vercel AI Gateway. Added later on the Settings page. |
| Disk space | ~300 MB for dependencies, plus your paper data | SQLite database grows with your corpus |

### Build toolchain by OS

- **macOS:** `xcode-select --install`
- **Debian/Ubuntu:** `sudo apt install build-essential python3`
- **Fedora/RHEL:** `sudo dnf group install "Development Tools"` and `sudo dnf install python3`
- **Windows:** Install Visual Studio Build Tools (the "Desktop development with C++" workload) or run `npm install --global windows-build-tools` in an elevated PowerShell.

---

## Default: local SQLite (recommended)

### 1. Clone and install

```bash
git clone https://github.com/ErenDexter/ResearchQ.git
cd ResearchQ
pnpm install
```

If `pnpm install` fails on the `better-sqlite3` step, see [Troubleshooting](#troubleshooting).

### 2. Start

```bash
pnpm dev
```

Open http://localhost:5173. The database is created on first start, and you land on the page for your first project. See [quickstart.md](quickstart.md) for what to do from there.

There is nothing to configure first. API keys go on the **Settings** page. To change where the database or PDFs are kept, or to require a login, copy `.env.example` to `.env`; see [configuration.md](configuration.md).

---

## Alternative: Postgres

ResearchQ can also run against a Postgres database — useful if you want to deploy it as a shared service for a research group.

### 1. Provision a Postgres instance

Anything that speaks Postgres 14+ works: local `postgres`, Docker, Neon, Supabase, a managed service at your institution, etc.

### 2. Configure

```env
DB_DIALECT=postgres
DATABASE_URL=postgresql://USER:PASSWORD@HOST:PORT/DB
```

### 3. Apply the schema

```bash
pnpm db:push:pg
```

### 4. Start the server

```bash
pnpm dev
```

The runtime and CLI tooling pick up `DB_DIALECT=postgres` automatically.

---

## Production build

```bash
pnpm build
pnpm preview    # quick local test
```

Start it with `pnpm start`. The output is a Node.js server (via `@sveltejs/adapter-node`), which reads its settings from the environment, not from `.env`. Deploy the `build/` directory behind any Node-capable host (a VM, a container, Digital Ocean App Platform, Fly.io, etc.). Make sure the `.env` values are set on the host.

---

## Troubleshooting

### `better-sqlite3` fails to install

The `better-sqlite3` package builds a native module on install. If that fails:

- **Windows:** Install the Visual Studio Build Tools with the C++ workload. Close and reopen your terminal so the updated `PATH` is picked up. Re-run `pnpm install`.
- **macOS / Linux:** Ensure a C++ toolchain and Python 3 are available (see [Build toolchain by OS](#build-toolchain-by-os)). If you see a Python 2 error, ensure `python3` resolves.
- **All platforms:** Delete `node_modules` and `pnpm-lock.yaml`, then retry `pnpm install`.

### "DATABASE_URL is not set (postgres mode)"

You set `DB_DIALECT=postgres` but didn't set `DATABASE_URL`. Either set both, or unset `DB_DIALECT` to fall back to SQLite.

### "… didn't accept the API key"

Open **Settings**, replace the key, and press **Test**. Keys saved there are used instead of any in `.env`.

### The page loads forever on the project creation screen

AI setup can take 10–30 seconds, depending on your provider. If it fails, the page says why, and **Continue without AI** creates the project anyway.

### I want to start over from scratch

Stop the server, delete the `data/` folder, and start again. This wipes all projects, papers, downloaded PDFs, saved keys and search history.

### More help

- Check [faq.md](faq.md) for commonly asked questions.
- Search [existing issues](../../../issues).
- Open a [new issue](../../../issues/new?template=bug_report.md) or a [discussion](../../../discussions).
