@echo off
rem Stops the GDAS app. Run with -All to stop Postgres, Redis, S3 and Mailpit as well.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\local\stop-gdas.ps1" %*
pause
