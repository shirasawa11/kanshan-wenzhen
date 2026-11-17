<#
.SYNOPSIS
  Package this project and upload it to a cloud server.

.DESCRIPTION
  The code is not on GitHub, so: package locally -> scp -> extract on server.

  NOTE: cases/precomputed/*.json is excluded by .gitignore. It MUST be uploaded,
  otherwise the demo degrades to live calls (2 chat calls + ~14 searches per run).

  Excluded from the archive: node_modules / .next / .cache / .git / .env.local
  (regenerated on the server, or local-only secrets).

.PARAMETER HostName
  Server domain or public IP.

.PARAMETER User
  SSH user, default root.

.PARAMETER RemoteDir
  Project directory on the server, default /srv/kanshan.

.EXAMPLE
  .\deploy\upload.ps1 -HostName your-domain.com -User root

.EXAMPLE
  .\deploy\upload.ps1 -HostName example.com -PackageOnly
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$HostName,

  [string]$User = 'root',
  [string]$RemoteDir = '/srv/kanshan',
  [switch]$PackageOnly
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$archive = Join-Path $env:TEMP 'kanshan.tar.gz'

Write-Host "==> Packaging $root" -ForegroundColor Cyan

Push-Location $root
try {
  if (Test-Path $archive) { Remove-Item $archive -Force }

  # bsdtar (bundled with Windows 10+) supports --exclude
  tar -czf $archive `
    --exclude='./node_modules' `
    --exclude='./.next' `
    --exclude='./.cache' `
    --exclude='./.git' `
    --exclude='./.env.local' `
    --exclude='./.env' `
    .
  if ($LASTEXITCODE -ne 0) { throw "tar failed (exit $LASTEXITCODE)" }
}
finally {
  Pop-Location
}

$sizeMb = [math]::Round((Get-Item $archive).Length / 1MB, 2)
Write-Host "==> Archive ready: $sizeMb MB -> $archive" -ForegroundColor Green

# Sanity check: the precomputed cache must be inside the archive
$precomputed = Get-ChildItem (Join-Path $root 'cases\precomputed') -Filter '*.json' -File |
  Where-Object { $_.Name -ne 'manifest.json' }
Write-Host "==> Precomputed entries included: $($precomputed.Count)" -ForegroundColor Green
if ($precomputed.Count -eq 0) {
  Write-Warning 'Precomputed cache is EMPTY. Demo will hit the network. Run precompute first.'
}

if ($PackageOnly) {
  Write-Host '==> -PackageOnly: skip upload' -ForegroundColor Yellow
  return
}

Write-Host "==> Uploading to ${User}@${HostName}:/tmp/" -ForegroundColor Cyan
scp $archive "${User}@${HostName}:/tmp/kanshan.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "scp failed (exit $LASTEXITCODE)" }

Write-Host "==> Extracting to $RemoteDir" -ForegroundColor Cyan
$remote = "set -e; mkdir -p $RemoteDir; tar -xzf /tmp/kanshan.tar.gz -C $RemoteDir; chown -R kanshan:kanshan $RemoteDir; rm -f /tmp/kanshan.tar.gz; echo '--- extracted ---'; ls -1 $RemoteDir | head -20; echo '--- precomputed entries ---'; ls -1 $RemoteDir/cases/precomputed/*.json 2>/dev/null | wc -l"

ssh "${User}@${HostName}" $remote
if ($LASTEXITCODE -ne 0) { throw "remote extract failed (exit $LASTEXITCODE)" }

Write-Host ''
Write-Host '==> Upload done. Next, on the server:' -ForegroundColor Green
Write-Host @'
  cd /srv/kanshan
  sudo -u kanshan nano .env.local      # copy values from .env.production.example
  sudo -u kanshan npm ci
  sudo -u kanshan npm run build
  sudo cp deploy/kanshan.service /etc/systemd/system/
  sudo systemctl daemon-reload
  sudo systemctl enable --now kanshan
  sudo systemctl status kanshan --no-pager
'@ -ForegroundColor Green
