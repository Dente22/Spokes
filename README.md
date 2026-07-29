# Spokes

Local **MCP + skill** memory of your GitHub repositories for Cursor.

Instead of reinventing the wheel, the agent checks your owned repos first, pulls the useful “spokes,” and adapts them into the active project. If nothing fits, it codes as usual.

## What you get

- Brief memory cards per repo (summary, tags, tree overview, entry points)
- On-demand file/tree access via GitHub API (full code is not dumped into the index)
- Task journal: step-by-step what was searched/taken and from where
- Local web UI at `http://127.0.0.1:3847` with three tabs:
  - **Connection** — GitHub login and sync settings
  - **Repositories** — searchable list with a per-repo toggle
  - **Reuse flow** — a live diagram of task → repository → code taken → logic → result
    - receives new agent steps over SSE without page reloads
    - follows the most recently active task by default
    - highlights and animates the latest node/edge
    - shows the six latest actions and supports pausing auto-follow
    - renders every journal action as a sequential node (no chain-length limit)
    - opens a drill-down drawer for each node with source repo/file/lines, target file/lines,
      explanation, raw event, and the exact source snippet fetched from GitHub

## Requirements

- Node.js 20+
- GitHub Personal Access Token with access to your repositories
- Cursor with MCP enabled

## Install

```bash
cd D:\Project\Spokes
npm install
```

### 1. Register MCP in Cursor

Add to your Cursor MCP settings (`~/.cursor/mcp.json` or Cursor Settings → MCP):

```json
{
  "mcpServers": {
    "spokes": {
      "command": "npx",
      "args": ["tsx", "D:/Project/Spokes/src/index.ts"]
    }
  }
}
```

When Cursor starts Spokes, it also starts the local web UI.

### 2. Install the skill (global)

Copy the skill into your personal skills folder:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.cursor\skills\spokes" | Out-Null
Copy-Item "D:\Project\Spokes\skill\SKILL.md" "$env:USERPROFILE\.cursor\skills\spokes\SKILL.md" -Force
```

### 3. Configure

1. Open Cursor (so Spokes MCP starts)
2. Open [http://127.0.0.1:3847](http://127.0.0.1:3847)
3. Click **Connect GitHub**, sign in, and approve Spokes
4. Repositories sync automatically after connection

### GitHub OAuth App setup

Spokes uses GitHub's Device Flow. Before distributing it, register a GitHub OAuth App,
enable **Device Flow**, and bundle its public Client ID:

```powershell
$env:SPOKES_GITHUB_CLIENT_ID = "your_client_id"
```

For local development, the Client ID can also be entered once in the web UI.
An OAuth Client ID is public; do not embed a client secret in this local application.

Web-only (without MCP stdio), for setup/debug:

```bash
npm run dev:web
```

## MCP tools

| Tool | Purpose |
|------|---------|
| `list_repos` | List known repo cards |
| `search_repos` | Find candidates for a task |
| `get_repo_card` | Full brief card |
| `list_tree` | Browse repo paths |
| `get_file` | Read file / line range |
| `search_in_repo` | GitHub code search in one repo |
| `start_task` | Open audit task |
| `log_step` | Record reuse step |
| `get_task_journal` | Read task steps |

## Troubleshooting

**The UI reports an unknown endpoint or a non-JSON response.** An older Spokes process is
serving the port. On Windows two processes can bind the same loopback port, so Spokes verifies
ownership after binding and retires an older instance on startup. Restart Spokes in Cursor
(Settings → MCP) and reload the page.

## Data location

All local state lives in `~/.spokes/`:

- `spokes.db` — cards, settings, task journal
- `cache/` — reserved for future file cache

## Sync modes

- **On start** (default) — refresh when Spokes/Cursor starts
- **Manual** — only when you click Sync
- **Hourly** — while the process is running

## Privacy

- Runs only on your machine
- Token stored locally in SQLite under `~/.spokes`
- Code is fetched from GitHub on demand; brief cards keep only short navigation memory

## Development

```bash
npm run dev        # MCP stdio + web UI
npm run dev:web    # web UI only
npm run typecheck
```
