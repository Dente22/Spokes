#Requires -Version 5.1
<#
.SYNOPSIS
  Removes Spokes MCP entry and skill. Optionally deletes the install folder.
#>

[CmdletBinding()]
param(
  [string]$InstallDir = "",
  [switch]$RemoveFiles,
  [switch]$Force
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

Write-Host "Spokes uninstall" -ForegroundColor White

Write-Step "Removing MCP entry from ~/.cursor/mcp.json"
$mcpPath = Join-Path $env:USERPROFILE ".cursor\mcp.json"
if (Test-Path $mcpPath) {
  try {
    $parsed = Get-Content -Raw $mcpPath | ConvertFrom-Json
    if ($parsed.mcpServers -and $parsed.mcpServers.spokes) {
      $parsed.mcpServers.PSObject.Properties.Remove("spokes")
      $utf8 = New-Object System.Text.UTF8Encoding $false
      $json = ($parsed | ConvertTo-Json -Depth 8) + "`n"
      [System.IO.File]::WriteAllText($mcpPath, $json, $utf8)
      Write-Ok "Removed 'spokes' from mcp.json"
    } else {
      Write-Warn "No 'spokes' entry found"
    }
  } catch {
    Write-Warn "Could not update mcp.json: $($_.Exception.Message)"
  }
} else {
  Write-Warn "mcp.json not found"
}

Write-Step "Removing Cursor skill"
$skillDir = Join-Path $env:USERPROFILE ".cursor\skills\spokes"
if (Test-Path $skillDir) {
  Remove-Item -Recurse -Force $skillDir
  Write-Ok "Removed $skillDir"
} else {
  Write-Warn "Skill folder not found"
}

$dir = $InstallDir
if (-not $dir -and $PSScriptRoot) {
  $dir = Split-Path -Parent $PSScriptRoot
}
if (-not $dir) {
  $dir = Join-Path $env:LOCALAPPDATA "Spokes"
}

if ($RemoveFiles) {
  Write-Step "Removing install files"
  if (Test-Path $dir) {
    if (-not $Force) {
      $answer = Read-Host "Delete $dir ? (y/N)"
      if ($answer -notin @("y", "Y", "yes", "YES")) {
        Write-Warn "Skipped deleting files"
        exit 0
      }
    }
    Remove-Item -Recurse -Force $dir
    Write-Ok "Deleted $dir"
  } else {
    Write-Warn "Install dir not found: $dir"
  }
} else {
  Write-Warn "App files kept at $dir (pass -RemoveFiles to delete)"
}

Write-Host ""
Write-Host "Done. Restart Cursor to drop the MCP process." -ForegroundColor Green
Write-Host "Local data ~/.spokes was NOT deleted (tokens/journal). Remove it manually if you want a full wipe."