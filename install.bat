@echo off
setlocal
title Spokes installer
cd /d "%~dp0"

echo.
echo  Spokes — install into Cursor MCP
echo  --------------------------------
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" %*
set ERR=%ERRORLEVEL%

echo.
if %ERR% neq 0 (
  echo Install failed with code %ERR%.
  pause
  exit /b %ERR%
)

echo Press any key to close...
pause >nul
exit /b 0
