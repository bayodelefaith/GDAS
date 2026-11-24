# Stops the GDAS app (API, worker, web). Add -All to stop the supporting services (Postgres, Redis, S3, Mailpit) too.
#
#   powershell -ExecutionPolicy Bypass -File scripts/local/stop-gdas.ps1          (or double-click stop-gdas.bat)
#   ... -All
param([switch]$All)

$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

Write-Host 'Stopping the API, worker and web app...'
# Whatever is listening on the app's ports, and the watchers that start them (only ours: they are tied to this folder).
$ports = Get-NetTCPConnection -State Listen -LocalPort 3000, 5173 -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique
$ours = Get-CimInstance Win32_Process |
  Where-Object { $_.Name -in 'node.exe', 'powershell.exe', 'cmd.exe' -and $_.CommandLine -like "*$Root*" -and $_.CommandLine -match 'nest|main\.worker|vite|tsup|concurrently|pnpm.*dev' } |
  Select-Object -ExpandProperty ProcessId
foreach ($id in @($ports) + @($ours) | Where-Object { $_ } | Sort-Object -Unique) {
  if ($id -ne $PID) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
}
Start-Sleep -Seconds 2
$still = Get-NetTCPConnection -State Listen -LocalPort 3000, 5173 -ErrorAction SilentlyContinue
if ($still) { Write-Host 'Something is still listening on 3000 or 5173. Close the "GDAS: API, worker and web" window.' -ForegroundColor Yellow }
else { Write-Host 'The app is stopped.' -ForegroundColor Green }

if ($All) {
  Write-Host 'Stopping the supporting services...'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'services.ps1') stop
}
