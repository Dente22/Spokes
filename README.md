<div align="center">

<img src="assets/banner.png" alt="Spokes — reuse your own code" width="100%" />

<h1>Spokes</h1>

<b>Local MCP memory of your GitHub repositories for Cursor.</b><br/>
<sub>Your agent reuses code you already wrote instead of reinventing the wheel.</sub>

<br/><br/>

<a href="#-quick-start"><img src="https://img.shields.io/badge/Quick%20Start-3DB8A8?style=for-the-badge&logoColor=white" alt="Quick Start" /></a>
&nbsp;
<a href="#-how-it-works"><img src="https://img.shields.io/badge/How%20it%20works-152024?style=for-the-badge" alt="How it works" /></a>
&nbsp;
<a href="#-mcp-tools"><img src="https://img.shields.io/badge/MCP%20Tools-152024?style=for-the-badge" alt="MCP Tools" /></a>

<br/>

![Platform](https://img.shields.io/badge/platform-Windows-0B1214?style=flat-square)
![Node](https://img.shields.io/badge/node-%E2%89%A520-3DB8A8?style=flat-square)
![Runtime](https://img.shields.io/badge/MCP-Cursor-2A9D8F?style=flat-square)
![Auth](https://img.shields.io/badge/auth-GitHub%20OAuth-152024?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-0B1214?style=flat-square)

</div>

---

## 💡 Why Spokes

AI agents love to reinvent things you already built. You have working auth, a music
catalog, a UI kit, a bot — scattered across your GitHub repos — but the agent writes it
all again from scratch, slightly differently, every time.

**Spokes gives the agent a memory of *your* repositories.** Before writing new code, it
checks what you already have, pulls the useful *spokes*, and adapts them into the current
project. If nothing fits, it codes as usual.

> Think of each of your repos as a spoke. Spokes brings the right ones into the hub — your
> active project.

## ✨ Features

- 🧠 **Repo memory cards** — short summary, tags, tree overview, and entry points per repo
- 🔍 **On-demand code access** — files & trees fetched from GitHub only when needed (no giant index dump)
- 🧾 **Reuse journal** — every search and every piece taken is logged: what, from where, and why
- 🌊 **Live Reuse flow UI** — a real-time diagram of `task → repo → code taken → logic → result`
- 🔒 **Local-first** — runs on your machine; token stays in local SQLite
- 🔑 **GitHub OAuth (Device Flow)** — no personal access token juggling for everyday use

## 🚀 Quick Start

> Cursor has no public API to auto-register an MCP from an `.exe`, so Spokes ships an
> installer that writes the config for you and copies the skill.

### One command (recommended)

```powershell
irm https://raw.githubusercontent.com/Dente22/Spokes/main/scripts/install.ps1 | iex
```

Then:

1. **Fully restart Cursor**
2. Open **[http://127.0.0.1:3847](http://127.0.0.1:3847)** → **Connect GitHub**
3. Approve Spokes in the browser — done

No OAuth developer setup. No Personal Access Token. No Visual Studio Build Tools on a normal install.

### Double-click

1. Download the latest release ZIP (or clone this repo)
2. Run **`install.bat`**
3. Restart Cursor → Connect GitHub

The installer will:

- 📦 place Spokes in `%LOCALAPPDATA%\Spokes`
- 🟢 use a **portable Node 22** runtime when system Node is missing or too new (24+) for `better-sqlite3`
- ⬇️ run `npm install`
- 🧩 merge a `"spokes"` entry into `%USERPROFILE%\.cursor\mcp.json` (other MCPs kept)
- 🔑 inject the public GitHub OAuth Client ID (`SPOKES_GITHUB_CLIENT_ID`)
- 🎯 copy the skill to `%USERPROFILE%\.cursor\skills\spokes\`

Uninstall anytime with **`uninstall.bat`** (or `scripts\uninstall.ps1 -RemoveFiles`).

## 🧭 How it works

```
                ┌──────────────────────────────────────────────┐
   You ask ───▶ │  Cursor agent  +  Spokes skill               │
                └───────────────┬──────────────────────────────┘
                                │ search_repos / get_file / log_step
                                ▼
                ┌──────────────────────────────────────────────┐
                │  Spokes MCP (local)                          │
                │   • repo memory cards (SQLite)               │
                │   • GitHub API on demand                     │
                │   • task journal                             │
                └───────────────┬──────────────────────────────┘
                                │ SSE
                                ▼
                     http://127.0.0.1:3847  ── Reuse flow UI
```

1. The skill tells the agent to consult Spokes **before** writing non-trivial code.
2. `search_repos` finds candidate repos; `list_tree` / `get_file` pull only what's needed.
3. Each reuse is recorded with `log_step` (source repo/path/lines → target file/lines + why).
4. The **Reuse flow** tab renders the whole chain live, node by node, with a drill-down
   drawer showing the exact source snippet fetched from GitHub.

## 🖥️ Web UI

Open **[http://127.0.0.1:3847](http://127.0.0.1:3847)** (starts automatically with the MCP):

| Tab | What it does |
|-----|--------------|
| **Connection** | GitHub login (OAuth Device Flow) and sync settings |
| **Repositories** | Searchable list of your repos with a per-repo enable toggle |
| **Reuse flow** | Live `task → repo → code → logic → result` diagram over SSE |

The Reuse flow follows the most recently active task, animates the latest node, renders
every journal action as a sequential node (no chain-length limit), and opens a drawer per
node with source repo/file/lines, target file/lines, explanation, and the raw event.

## 🧰 MCP tools

| Tool | Purpose |
|------|---------|
| `list_repos` | List known repo cards |
| `search_repos` | Find candidate repos for a task |
| `get_repo_card` | Full brief card for one repo |
| `list_tree` | Browse repo paths |
| `get_file` | Read a file or line range |
| `search_in_repo` | GitHub code search within one repo |
| `start_task` | Open an audit task |
| `log_step` | Record a reuse step |
| `get_task_journal` | Read task steps |

## ⚙️ Requirements

- Windows
- **Cursor** with MCP enabled
- A **GitHub account**
- Node.js is **optional** — the installer can download a portable Node 22 runtime

## 🔧 Manual install

```bash
git clone https://github.com/Dente22/Spokes.git
cd Spokes
# Prefer Node 20 or 22 on Windows
npm install
```

Then merge `mcp.json.example` into `~/.cursor/mcp.json` (adjust paths) and copy
`skill/SKILL.md` to `~/.cursor/skills/spokes/`. Restart Cursor, open the UI, and
connect GitHub.

<details>
<summary><b>Custom OAuth App (forks / advanced)</b></summary>

<br/>

Official Spokes builds already ship a public Device-Flow Client ID. If you fork the
project, register your own GitHub OAuth App, enable **Device Flow**, and set:

```powershell
$env:SPOKES_GITHUB_CLIENT_ID = "your_client_id"
```

An OAuth Client ID is public — **never** embed a client secret in this local application.

</details>

## 🔁 Sync modes

- **On start** (default) — refresh when Spokes/Cursor starts
- **Manual** — only when you click Sync
- **Hourly** — while the process is running

## 🔐 Privacy

- Runs only on your machine
- Token stored locally in SQLite under `~/.spokes`
- Code is fetched from GitHub on demand; cards keep only short navigation memory

## 🗂️ Data location

All local state lives in `~/.spokes/`:

- `spokes.db` — cards, settings, task journal
- `cache/` — reserved for future file cache

## 🩺 Troubleshooting

**Cursor shows `Cannot find module '...\src\index.ts'` for the spokes MCP.** Cursor does
not reliably apply the `cwd` field, so the entry script must be an **absolute** path in
`~/.cursor/mcp.json`:

```json
"args": [
  "C:/path/to/Spokes/node_modules/tsx/dist/cli.mjs",
  "C:/path/to/Spokes/src/index.ts"
]
```

Re-running the installer fixes this automatically.

**UI reports an unknown endpoint or a non-JSON response.** An older Spokes process is
serving the port. On Windows two processes can bind the same loopback port, so Spokes
verifies ownership after binding and retires the older instance on startup. Restart Spokes
in Cursor (Settings → MCP) and reload the page.

## 👩‍💻 Development

```bash
npm run dev        # MCP stdio + web UI
npm run dev:web    # web UI only
npm run resync     # re-pull repo cards
npm run typecheck
```

## 📄 License

MIT © [Dente22](https://github.com/Dente22)

<div align="center">
<br/>
<sub>Built to stop reinventing the wheel. 🛞</sub>
</div>
