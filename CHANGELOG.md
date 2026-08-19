# Spokes v0.2.2

Fix the Windows install that died at the end of `npm install` with `better-sqlite3` /
`node-gyp` / Visual Studio errors. The sqlite package already includes a prebuild;
npm was still trying to compile it.

## Install

```powershell
irm https://raw.githubusercontent.com/Dente22/Spokes/main/scripts/install.ps1 | iex
```

Or download this release ZIP, extract, and run `install.bat`.

## What's fixed

- Installer runs `npm install --ignore-scripts` and verifies the bundled prebuild
- Repo `.npmrc` skips native rebuilds so `git clone && npm install` works too
- README no longer tells typical users to install Visual Studio

---

# Spokes v0.2.1

Fix Windows PowerShell 5.1 parse errors in `install.ps1` caused by UTF-8 em-dashes
without a BOM (showed up as `вЂ"` and fake errors around `- use Node...`).

## Install

```powershell
irm https://raw.githubusercontent.com/Dente22/Spokes/main/scripts/install.ps1 | iex
```

Or download this release ZIP, extract, and run `install.bat`.

## What's fixed

- `install.ps1` saved as **UTF-8 with BOM**, fancy dashes replaced with ASCII `-`
- Safer `npm install` failure message (no fragile here-string bullets)

---

# Spokes v0.2.0

One-command install for Cursor, then Connect GitHub - no developer OAuth setup, no Visual Studio required on a normal Windows install.

## What's fixed

- **Portable Node 22** when system Node is missing or Node 24+ (avoids `better-sqlite3` / `node-gyp` / VS Build Tools failures)
- **Bundled public GitHub OAuth Client ID** - users only click **Connect GitHub**
- MCP entry uses the absolute Node path + `SPOKES_GITHUB_CLIENT_ID` env
- Clearer UI copy for the connection flow

## After install

1. Fully restart Cursor
2. Open http://127.0.0.1:3847
3. Click **Connect GitHub** and approve in the browser
