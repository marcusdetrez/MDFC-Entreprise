@echo off
rem Double-clic : demarre le serveur local et ouvre la fenetre Constellation (Windows).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js est introuvable. Installe-le depuis https://nodejs.org puis relance. & pause & exit /b 1)
if "%PORT%"=="" set PORT=4317
start "Constellation (serveur)" /min node server.js
timeout /t 2 /nobreak >nul
set URL=http://localhost:%PORT%
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=%URL% --window-size=1500,950
) else if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=%URL% --window-size=1500,950
) else (
  start "" %URL%
)
