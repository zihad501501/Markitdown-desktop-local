@echo off
title MarkItDown Desktop
cd /d "%~dp0"
if not exist "node_modules\" goto setup
if not exist "python\venv\Scripts\python.exe" goto setup
echo Starting MarkItDown App...
echo Please keep this window open while using the app!
call npm run dev
if errorlevel 1 pause
exit /b

:setup
echo The app is not set up yet. Run these commands in this folder once:
echo.
echo   npm install
echo   python -m venv python\venv
echo   python\venv\Scripts\python -m pip install -r python\requirements.txt
echo.
pause
