#Requires -Version 5.1
<#
.SYNOPSIS
  Installs Spokes into Cursor: app files + MCP entry + global skill.

.DESCRIPTION
  - Ensures Node.js 20+
  - Installs Spokes under %LOCALAPPDATA%\Spokes (or uses -InstallDir / current repo)
  - Runs npm install
  - Merges "spokes" into %USERPROFILE%\.cursor\mcp.json (keeps other MCP servers)
  - Copies skill to %USERPROFILE%\.cursor\skills\spokes\
  - Cursor has no public "register MCP" API - writing mcp.json is the supported way.

.EXAMPLE
  .\scripts\install.ps1

.EXAMPLE
  irm https://raw.githubusercontent.com/Dente22/Spokes/main/scripts/install.ps1 | iex
#>

[CmdletBinding()]
param(
  [string]$InstallDir = "",
  [string]$RepoUrl = "https://github.com/Dente22/Spokes.git",
  [string]$Branch = "main",
  [switch]$SkipNpm,
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"

function Write-Step([string]$Message) {
  Write-Host ""
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
  Write-Host "    $Message" -ForegroundColor Green
}

function Write-Warn([string]$Message) {
  Write-Host "    $Message" -ForegroundColor Yellow
}

function Test-IsSpokesRepo([string]$Path) {
  $pkg = Join-Path $Path "package.json"
  if (-not (Test-Path $pkg)) { return $false }
  try {
    $json = Get-Content -Raw -Path $pkg | ConvertFrom-Json
    return ($json.name -eq "spokes")
  } catch {
    return $false
  }
}

function Get-NodeMajor {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return $null }
  $ver = (& node -v) -replace "^v", ""
  if ($ver -match "^(\d+)") { return [int]$Matches[1] }
  return $null
}

function Ensure-Node {
  Write-Step "Checking Node.js"
  $major = Get-NodeMajor
  if ($null -eq $major) {
    throw "Node.js is not installed (or not on PATH). Install Node.js 20+ from https://nodejs.org and re-run this installer."
  }
  if ($major -lt 20) {
    throw "Node.js $major found - Spokes needs Node.js 20+. Upgrade from https://nodejs.org"
  }
  Write-Ok "Node.js $(& node -v) OK"
}

function Resolve-InstallDir {
  if ($InstallDir) {
    return [System.IO.Path]::GetFullPath($InstallDir)
  }

  if ($PSScriptRoot) {
    $repoRoot = Split-Path -Parent $PSScriptRoot
    if (Test-IsSpokesRepo $repoRoot) {
      Write-Ok "Using existing checkout: $repoRoot"
      return $repoRoot
    }
  }

  $fallback = Join-Path $env:LOCALAPPDATA "Spokes"
  Write-Ok "Will install to: $fallback"
  return $fallback
}

function Ensure-AppFiles([string]$Dir) {
  Write-Step "Installing Spokes files"

  if (Test-IsSpokesRepo $Dir) {
    if (Test-Path (Join-Path $Dir ".git")) {
      try {
        Push-Location $Dir
        git fetch --quiet origin $Branch 2>$null
        git checkout --quiet $Branch 2>$null
        git pull --ff-only --quiet origin $Branch 2>$null
        Write-Ok "Updated from git ($Branch)"
      } catch {
        Write-Warn "Git update skipped ($($_.Exception.Message))"
      } finally {
        Pop-Location
      }
    } else {
      Write-Ok "Using local files (not a git clone)"
    }
    return
  }

  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  $git = Get-Command git -ErrorAction SilentlyContinue
  if ($git) {
    if (Test-Path (Join-Path $Dir ".git")) {
      Push-Location $Dir
      try {
        git fetch --quiet origin $Branch
        git checkout --quiet $Branch
        git pull --ff-only --quiet origin $Branch
        Write-Ok "Pulled latest into $Dir"
      } finally {
        Pop-Location
      }
    } else {
      $parent = Split-Path -Parent $Dir
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
      if ((Get-ChildItem -Force $Dir -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0) {
        throw "Install directory is not empty and is not a Spokes repo: $Dir"
      }
      Remove-Item -Force -Recurse $Dir
      git clone --branch $Branch --depth 1 $RepoUrl $Dir
      Write-Ok "Cloned $RepoUrl -> $Dir"
    }
    return
  }

  Write-Warn "git not found - downloading ZIP from GitHub"
  $zipUrl = "https://github.com/Dente22/Spokes/archive/refs/heads/$Branch.zip"
  $tmpZip = Join-Path $env:TEMP "spokes-$Branch.zip"
  $tmpExtract = Join-Path $env:TEMP "spokes-extract-$Branch"
  Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing
  if (Test-Path $tmpExtract) { Remove-Item -Recurse -Force $tmpExtract }
  Expand-Archive -Path $tmpZip -DestinationPath $tmpExtract -Force
  $inner = Get-ChildItem $tmpExtract | Select-Object -First 1
  if (-not $inner) { throw "ZIP extract failed" }
  if (Test-Path $Dir) { Remove-Item -Recurse -Force $Dir }
  Move-Item $inner.FullName $Dir
  Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $tmpExtract -ErrorAction SilentlyContinue
  Write-Ok "Downloaded sources to $Dir"
}

function Install-Dependencies([string]$Dir) {
  if ($SkipNpm) {
    Write-Warn "Skipping npm install (-SkipNpm)"
    return
  }
  Write-Step "npm install"
  Push-Location $Dir
  try {
    npm install --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)" }
    Write-Ok "Dependencies installed"
  } finally {
    Pop-Location
  }
}

function Get-TsxCli([string]$Dir) {
  $candidates = @(
    (Join-Path $Dir "node_modules\tsx\dist\cli.mjs"),
    (Join-Path $Dir "node_modules\tsx\dist\cli.js")
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  return $null
}

function ConvertTo-PlainObject($Value) {
  if ($null -eq $Value) { return $null }
  if ($Value -is [System.Collections.IDictionary]) {
    $map = [ordered]@{}
    foreach ($key in $Value.Keys) {
      $map[[string]$key] = ConvertTo-PlainObject $Value[$key]
    }
    return $map
  }
  if ($Value -is [System.Management.Automation.PSCustomObject]) {
    $map = [ordered]@{}
    foreach ($prop in $Value.PSObject.Properties) {
      $map[$prop.Name] = ConvertTo-PlainObject $prop.Value
    }
    return $map
  }
  if ($Value -is [System.Collections.IEnumerable] -and -not ($Value -is [string])) {
    $list = @()
    foreach ($item in $Value) {
      $list += ,(ConvertTo-PlainObject $item)
    }
    return $list
  }
  return $Value
}

function Merge-McpConfig([string]$Dir) {
  Write-Step "Registering MCP in Cursor (~/.cursor/mcp.json)"

  $cursorDir = Join-Path $env:USERPROFILE ".cursor"
  $mcpPath = Join-Path $cursorDir "mcp.json"
  New-Item -ItemType Directory -Force -Path $cursorDir | Out-Null

  # Cursor does not reliably apply "cwd", so every path must be absolute.
  $dirPosix = ($Dir -replace "\\", "/")
  $entryPoint = "$dirPosix/src/index.ts"

  $tsxCli = Get-TsxCli $Dir
  if ($tsxCli) {
    $entry = [ordered]@{
      command = "node"
      args    = @(($tsxCli -replace "\\", "/"), $entryPoint)
      cwd     = $dirPosix
    }
  } else {
    Write-Warn "tsx not found under node_modules - falling back to npx"
    $entry = [ordered]@{
      command = "npx"
      args    = @("tsx", $entryPoint)
      cwd     = $dirPosix
    }
  }

  $servers = [ordered]@{}
  $extra = [ordered]@{}

  if (Test-Path $mcpPath) {
    $raw = Get-Content -Raw -Path $mcpPath
    if ($raw.Trim().Length -gt 0) {
      try {
        $parsed = $raw | ConvertFrom-Json
        if ($parsed.mcpServers) {
          foreach ($prop in $parsed.mcpServers.PSObject.Properties) {
            $servers[$prop.Name] = ConvertTo-PlainObject $prop.Value
          }
        }
        foreach ($prop in $parsed.PSObject.Properties) {
          if ($prop.Name -ne "mcpServers") {
            $extra[$prop.Name] = ConvertTo-PlainObject $prop.Value
          }
        }
        Write-Ok "Merging into existing mcp.json (other servers kept)"
      } catch {
        $backup = "$mcpPath.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
        Copy-Item $mcpPath $backup
        Write-Warn "Could not parse mcp.json - backed up to $backup and recreating"
        $servers = [ordered]@{}
        $extra = [ordered]@{}
      }
    }
  } else {
    Write-Ok "Creating new mcp.json"
  }

  $servers["spokes"] = $entry

  $out = [ordered]@{ mcpServers = $servers }
  foreach ($key in $extra.Keys) {
    $out[$key] = $extra[$key]
  }

  $json = ($out | ConvertTo-Json -Depth 8) + "`n"
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($mcpPath, $json, $utf8)
  Write-Ok "Wrote $mcpPath"
}

function Install-Skill([string]$Dir) {
  Write-Step "Installing Cursor skill"
  $src = Join-Path $Dir "skill\SKILL.md"
  if (-not (Test-Path $src)) {
    Write-Warn "skill/SKILL.md not found - skipped"
    return
  }
  $destDir = Join-Path $env:USERPROFILE ".cursor\skills\spokes"
  New-Item -ItemType Directory -Force -Path $destDir | Out-Null
  Copy-Item $src (Join-Path $destDir "SKILL.md") -Force
  Write-Ok "Skill -> $destDir\SKILL.md"
}

function Show-Done([string]$Dir) {
  Write-Host ""
  Write-Host "Spokes installed." -ForegroundColor Green
  Write-Host ""
  Write-Host "Next steps:"
  Write-Host "  1. Fully restart Cursor (so it reloads MCP)."
  Write-Host "  2. Settings -> MCP -> confirm 'spokes' is enabled / green."
  Write-Host "  3. Open http://127.0.0.1:3847 and click Connect GitHub."
  Write-Host ""
  Write-Host "Install path: $Dir"
  Write-Host "Uninstall:    $Dir\scripts\uninstall.ps1"
  Write-Host ""

  if (-not $NoOpen) {
    try { Start-Process "http://127.0.0.1:3847" } catch { }
  }
}

Write-Host "Spokes installer for Cursor" -ForegroundColor White
Ensure-Node
$dir = Resolve-InstallDir
Ensure-AppFiles $dir
Install-Dependencies $dir
Merge-McpConfig $dir
Install-Skill $dir
Show-Done $dir