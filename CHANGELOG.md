# Spokes v0.2.0

One-command install for Cursor, then Connect GitHub — no developer OAuth setup, no Visual Studio required on a normal Windows install.

## Install

```powershell
irm https://raw.githubusercontent.com/Dente22/Spokes/main/scripts/install.ps1 | iex
```

Or download this release ZIP, extract, and run `install.bat`.

## What's fixed

- **Portable Node 22** when system Node is missing or Node 24+ (avoids `better-sqlite3` / `node-gyp` / VS Build Tools failures)
- **Bundled public GitHub OAuth Client ID** — users only click **Connect GitHub**
- MCP entry uses the absolute Node path + `SPOKES_GITHUB_CLIENT_ID` env
- Clearer UI copy for the connection flow

## After install

1. Fully restart Cursor
2. Open http://127.0.0.1:3847
3. Click **Connect GitHub** and approve in the browser
