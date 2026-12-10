@echo off
setlocal
cd /d "%~dp0"
title Aeris Weather Dashboard

where py >nul 2>nul
if %errorlevel%==0 (
  set "PY=py -3"
) else (
  set "PY=python"
)

echo Starting Aeris Weather Dashboard on http://127.0.0.1:8000 ...
echo Keep this window open. Close it to stop the server.
echo.

start "" /b cmd /c "timeout /t 3 /nobreak >nul & start http://127.0.0.1:8000"
%PY% server.py
if errorlevel 1 (
  echo.
  echo Could not start the server. Make sure Python 3.10 or newer is installed:
  echo https://www.python.org/downloads/
  echo.
  pause
)
