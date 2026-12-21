@echo off
setlocal
rem UWIN MCP installer (Windows). Double-click to run.
rem Checks Node.js 20+ and runs scripts\install.mjs (all messages are printed by Node).
rem Keep this file ASCII-only: cmd misreads UTF-8 Korean lines in batch files.
cd /d "%~dp0"
if not exist "%~dp0package.json" (
  echo.
  echo [UWIN MCP] Please extract the zip first, then run install-windows.bat inside the extracted UWIN-MCP folder.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 goto nonode
set "NODE_MAJOR=0"
for /f "delims=" %%m in ('node -p "parseInt(process.versions.node)"') do set "NODE_MAJOR=%%m"
if %NODE_MAJOR% LSS 20 goto nonode
node "%~dp0scripts\install.mjs"
echo.
pause
exit /b %errorlevel%

:nonode
echo.
echo [UWIN MCP] Node.js 20 or later (LTS) is required. Opening the download page.
echo            Install the LTS version, then run this file again.
start https://nodejs.org/ko
pause
exit /b 1
