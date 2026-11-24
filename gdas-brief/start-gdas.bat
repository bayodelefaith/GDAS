@echo off
rem Starts GDAS (services, database changes, API, worker, web) and opens the browser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\local\start-gdas.ps1" %*
if errorlevel 1 (
  echo.
  echo Something went wrong. Read the message above.
)
pause
