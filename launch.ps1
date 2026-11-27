# Start Chrome without hardware acceleration, then start the watchparty host.
# Chrome must be fully closed, otherwise the --disable-gpu flag is ignored.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$netflix = 'https://www.netflix.com/browse'

$busy = Get-NetTCPConnection -LocalPort 8090 -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  Write-Host 'Host is already running.' -ForegroundColor Green
  $line = (Get-Content "$env:TEMP\watchparty-host.log" -ErrorAction SilentlyContinue | Select-String 'guest:').Line
  if ($line) { Write-Host $line }
  exit 0
}

$running = Get-Process chrome -ErrorAction SilentlyContinue
if ($running) {
  Write-Host 'Chrome is running. Quit it completely, then run this script again,' -ForegroundColor Yellow
  Write-Host 'otherwise Chrome keeps hardware acceleration and the guest sees black video.' -ForegroundColor Yellow
} else {
  Start-Process 'chrome.exe' -ArgumentList '--disable-gpu', '--new-window', $netflix
  Start-Sleep -Seconds 6
}

$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $exe)) {
  throw "Electron not found. Run: npm install  (in $root)"
}

Start-Process -FilePath $exe -ArgumentList '.', '--auto=Netflix' -WorkingDirectory $root
Write-Host 'Host started. The guest link is shown in the watchparty window and in %TEMP%\watchparty-host.log'
