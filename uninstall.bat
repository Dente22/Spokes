@echo off
setlocal
title Spokes uninstall
cd /d "%~dp0"

echo.
echo  Spokes — remove from Cursor MCP
echo  -------------------------------
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall.ps1" %*
set ERR=%ERRORLEVEL%

echo.
pause
exit /b %ERR%
