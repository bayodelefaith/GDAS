# Runs GDAS's dev services natively on Windows, with no Docker.
#   powershell -ExecutionPolicy Bypass -File scripts/local/services.ps1 setup    (one time: downloads/initialises)
#   powershell -ExecutionPolicy Bypass -File scripts/local/services.ps1 start
#   powershell -ExecutionPolicy Bypass -File scripts/local/services.ps1 status
#   powershell -ExecutionPolicy Bypass -File scripts/local/services.ps1 stop
# Same ports and credentials as docker-compose.yml, so .env does not change:
#   Postgres 5433 (gdas/gdas) | Redis 6379 | S3 9000 (minioadmin/minioadmin, bucket gdas-files) | Mailpit SMTP 1025, inbox 8025
# Everything lives in .local/ (git-ignored). Stop docker compose first: both use the same ports.
param([Parameter(Mandatory = $true)][ValidateSet('setup', 'start', 'stop', 'status')][string]$Action)

$ErrorActionPreference = 'Stop'
$Root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$Local = Join-Path $Root '.local'
$PgBin = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_ctl.exe' -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1).DirectoryName
$PgData = Join-Path $Local 'pgdata'
$MinioExe = Join-Path $Local 'bin\rustfs.exe'
$MailpitExe = Join-Path $Local 'bin\mailpit.exe'
$MinioData = Join-Path $Local 'minio-data'
$RedisExe = Join-Path $Local 'redis\redis-server.exe'
$RedisData = Join-Path $Local 'redis-data'

function Test-Port($p) { [bool](Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue) }
function Get-Download($url, $dest) {
  New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
  Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing
}

switch ($Action) {
  'setup' {
    if (-not $PgBin) { throw 'PostgreSQL is not installed (expected C:\Program Files\PostgreSQL\<version>).' }
    New-Item -ItemType Directory -Force $Local | Out-Null

    # Postgres: a separate cluster in .local/pgdata so the existing install's data is never touched.
    if (-not (Test-Path (Join-Path $PgData 'PG_VERSION'))) {
      $pw = Join-Path $Local 'pgpw.tmp'; Set-Content $pw 'gdas' -NoNewline
      & "$PgBin\initdb.exe" -D $PgData -U gdas --pwfile=$pw -E UTF8 --locale=C --auth=scram-sha-256
      Remove-Item $pw
      Add-Content (Join-Path $PgData 'postgresql.conf') "`nport = 5433`ntimezone = 'Africa/Lagos'`nlisten_addresses = 'localhost'"
      & "$PgBin\pg_ctl.exe" -D $PgData -l (Join-Path $Local 'postgres.log') -w start
      $env:PGPASSWORD = 'gdas'
      & "$PgBin\createdb.exe" -h localhost -p 5433 -U gdas gdas
      & "$PgBin\pg_ctl.exe" -D $PgData -w stop
    }

    # Object storage (MinIO, same S3 API on :9000) and Mailpit (SMTP catcher).
    # (MinIO's open-source binaries are no longer published, so use RustFS, the same server docker-compose uses.)
    if (-not (Test-Path $MinioExe)) {
      $zip = Join-Path $Local 'rustfs.zip'
      Get-Download 'https://github.com/rustfs/rustfs/releases/latest/download/rustfs-windows-x86_64-latest.zip' $zip
      Expand-Archive $zip -DestinationPath (Join-Path $Local 'bin') -Force; Remove-Item $zip
    }
    if (-not (Test-Path $MailpitExe)) {
      $zip = Join-Path $Local 'mailpit.zip'
      Get-Download 'https://github.com/axllent/mailpit/releases/latest/download/mailpit-windows-amd64.zip' $zip
      Expand-Archive $zip -DestinationPath (Join-Path $Local 'bin') -Force; Remove-Item $zip
    }

    # Redis: portable Windows build (tporadowski, Redis 5.0.14, the minimum BullMQ supports). No admin needed.
    if (-not (Test-Path $RedisExe)) {
      $zip = Join-Path $Local 'redis.zip'
      Get-Download 'https://github.com/tporadowski/redis/releases/download/v5.0.14.1/Redis-x64-5.0.14.1.zip' $zip
      Expand-Archive $zip -DestinationPath (Join-Path $Local 'redis') -Force; Remove-Item $zip
    }
    foreach ($f in @($MinioExe, $MailpitExe, $RedisExe)) { if (-not (Test-Path $f)) { throw "Setup incomplete: $f is missing." } }
    Write-Host 'Setup done. Run: services.ps1 start   then: pnpm db:migrate ; pnpm db:seed' -ForegroundColor Green
  }

  'start' {
    foreach ($p in 5433, 6379, 9000, 1025) {
      if (Test-Port $p) { Write-Host "Port $p is already in use (docker compose still up?). Skipping whatever owns it." -ForegroundColor Yellow }
    }
    if (-not (Test-Port 5433)) { & "$PgBin\pg_ctl.exe" -D $PgData -l (Join-Path $Local 'postgres.log') -w start }
    if (-not (Test-Port 6379)) {
      New-Item -ItemType Directory -Force $RedisData | Out-Null
      Start-Process $RedisExe -ArgumentList '--port', '6379', '--bind', '127.0.0.1', '--dir', $RedisData, '--appendonly', 'yes', '--maxmemory-policy', 'noeviction' -WindowStyle Hidden
    }
    if (-not (Test-Port 9000)) {
      New-Item -ItemType Directory -Force $MinioData | Out-Null
      $env:RUSTFS_ACCESS_KEY = 'minioadmin'; $env:RUSTFS_SECRET_KEY = 'minioadmin'
      $env:RUSTFS_ADDRESS = ':9000'; $env:RUSTFS_CONSOLE_ENABLE = 'true'; $env:RUSTFS_VOLUMES = $MinioData
      Start-Process $MinioExe -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $Local 'rustfs.log') -RedirectStandardError (Join-Path $Local 'rustfs.err.log')
      for ($i = 0; $i -lt 60 -and -not (Test-Port 9000); $i++) { Start-Sleep 1 }
      Push-Location $Root; pnpm --filter '@gdas/api' exec tsx scripts/make-bucket.ts; Pop-Location
    }
    if (-not (Test-Port 1025)) {
      Start-Process $MailpitExe -ArgumentList '--smtp', 'localhost:1025', '--listen', 'localhost:8025' -WindowStyle Hidden
    }
    & $PSCommandPath status
  }

  'stop' {
    if (Test-Port 5433) { & "$PgBin\pg_ctl.exe" -D $PgData -m fast stop }
    Stop-Process -Name rustfs, mailpit, redis-server -ErrorAction SilentlyContinue
  }

  'status' {
    foreach ($s in @(@('Postgres', 5433), @('Redis', 6379), @('S3 storage', 9000), @('Mailpit SMTP', 1025), @('Mailpit inbox', 8025))) {
      '{0,-14} :{1,-5} {2}' -f $s[0], $s[1], $(if (Test-Port $s[1]) { 'up' } else { 'down' })
    }
  }
}
