# Starts everything GDAS needs on this machine, in one go (no Docker):
#   1. the supporting services (Postgres, Redis, S3 storage, Mailpit) if they are not already running
#   2. any database changes that have not been applied yet
#   3. the API, the background worker and the web app, in their own window (close that window to stop them)
# Then it waits until the app answers, prints the address and the demo logins, and opens the browser.
#
#   powershell -ExecutionPolicy Bypass -File scripts/local/start-gdas.ps1            (or double-click start-gdas.bat)
#   ... -NoBrowser     do not open the browser
#   ... -SkipMigrate   do not check for database changes
param(
  [switch]$NoBrowser,
  [switch]$SkipMigrate
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$WebUrl = 'http://localhost:5173'
$ApiHealth = 'http://localhost:3000/api/v1/health'

function Test-Port($p) { [bool](Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue) }
function Wait-Until($what, [scriptblock]$ready, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    try { if (& $ready) { return } } catch { }
    Start-Sleep -Seconds 2
  }
  throw "$what did not come up within $seconds seconds."
}
function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }

Set-Location $Root

# 1. Supporting services ---------------------------------------------------------------------------------------------
Step 'Supporting services (Postgres, Redis, S3 storage, Mailpit)'
$needed = 5433, 6379, 9000, 1025
if ($needed | Where-Object { -not (Test-Port $_) }) {
  # Run in this same window, not as a separate process: the services it launches would keep that process's output open
  # and this script would wait for it for ever.
  & (Join-Path $PSScriptRoot 'services.ps1') -Action start
  Wait-Until 'Postgres' { Test-Port 5433 } 60
  Wait-Until 'Redis' { Test-Port 6379 } 30
}
& (Join-Path $PSScriptRoot 'services.ps1') -Action status

# 2. Database changes ------------------------------------------------------------------------------------------------
if (-not $SkipMigrate) {
  Step 'Database changes'
  # Prisma writes progress to stderr, which Windows PowerShell would treat as a failure: only the exit code counts here.
  $ErrorActionPreference = 'Continue'
  & pnpm --filter '@gdas/api' exec prisma migrate deploy
  $migrated = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($migrated -ne 0) { throw 'Applying the database changes failed. Nothing was started.' }
}

# 3. The app ---------------------------------------------------------------------------------------------------------
Step 'API, worker and web app'
if ((Test-Port 3000) -or (Test-Port 5173)) {
  Write-Host 'Something is already listening on port 3000 or 5173, so the app is probably already running.' -ForegroundColor Yellow
  Write-Host 'Run stop-gdas.bat first if you want a clean start.' -ForegroundColor Yellow
} else {
  # Its own window: closing it stops the app. Everything the app prints goes to .local\app.log (open it to see why
  # something is not working); a plain cmd redirect is used because PowerShell turns a program's error text into noise.
  $log = Join-Path $Root '.local\app.log'
  New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
  $inner = "title GDAS: API, worker and web && echo GDAS is running in this window. Close it to stop GDAS. && echo Everything it prints goes to .local\app.log && pnpm dev > .local\app.log 2>&1"
  Start-Process cmd -WorkingDirectory $Root -ArgumentList '/k', "`"$inner`""
  Write-Host 'Started in a new window ("GDAS: API, worker and web"). The first start takes a minute or two. Log: .local\app.log'
}

Step 'Waiting for the app'
Wait-Until 'The API' { (Invoke-WebRequest -Uri $ApiHealth -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } 240
Wait-Until 'The web app' { (Invoke-WebRequest -Uri $WebUrl -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } 120

Write-Host ''
Write-Host "GDAS is running." -ForegroundColor Green
Write-Host "  App:      $WebUrl"
Write-Host '  Emails:   http://localhost:8025   (Mailpit: every email the app sends lands here)'
Write-Host ''
Write-Host 'Demo accounts (password for all: Demo-Pass-2026!):'
Write-Host '  admin@demo.gdas.test, ops@demo.gdas.test            need a code: run  pnpm --filter @gdas/api demo:code'
Write-Host '  attendant.cathedral@demo.gdas.test, attendant.oda@demo.gdas.test   (till PIN 1234)'
Write-Host '  farm.akure@demo.gdas.test, supply@demo.gdas.test'
Write-Host ''
Write-Host 'To stop: close the "GDAS: API, worker and web" window, or run stop-gdas.bat.'
if (-not $NoBrowser) { Start-Process $WebUrl }
