@echo off
REM ===================================================================
REM  Inventory Audit App - development environment bootstrap (Windows)
REM
REM  Installs the tools only. It does NOT clone the repo or run
REM  npm install - those are steps 2 and 3 in README.md and belong
REM  there, because they are per-clone, not per-machine.
REM
REM  Safe to run twice. winget skips anything already installed.
REM ===================================================================

echo.
echo  Inventory Audit App - environment setup
echo  =======================================
echo.

REM --- winget present? Everything below depends on it. ---------------
where winget >nul 2>&1
if errorlevel 1 (
    echo  [X] winget was not found on this machine.
    echo.
    echo      winget ships with App Installer from the Microsoft Store.
    echo      Install "App Installer", reopen this window, and run this
    echo      script again. On older Windows 10 builds you may need to
    echo      install the four tools manually - see README.md.
    echo.
    pause
    exit /b 1
)

echo  [1/4] Git
winget install --id Git.Git -e --source winget --accept-package-agreements --accept-source-agreements
echo.

echo  [2/4] Node.js LTS  ^(this project needs 22.13.0 or newer^)
winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements
echo.

echo  [3/4] Visual Studio Code
winget install --id Microsoft.VisualStudioCode -e --source winget --accept-package-agreements --accept-source-agreements
echo.

echo  ---------------------------------------------------------------
echo   The npm install below needs Git and Node on PATH.
echo   A brand new install does not update THIS window's PATH.
echo   If it fails with "not recognized", close this window,
echo   open a new one, and run this script again - the second run
echo   will skip everything already installed.
echo  ---------------------------------------------------------------
echo.

echo  [4/4] Claude Code
call npm install -g @anthropic-ai/claude-code
if errorlevel 1 echo   ^!^! Claude Code install failed - see the PATH note above.
echo.

echo  ===============================================================
echo   Tool install finished.
echo.
echo   Verify - each of these should print a version, not an error:
echo.
echo       git --version
echo       node --version        ^(must be v22.13.0 or newer^)
echo       code --version
echo       claude --version
echo.
echo   NEXT: follow README.md from step 2 - clone the repo, then
echo   run  npm install  inside the clone.
echo  ===============================================================
echo.
pause
