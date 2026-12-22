<#
  Copies shop data files from the live server to the backup drive, checks each copy, and tells the
  server which ones arrived. The server deletes old bills only after that.

    powershell -ExecutionPolicy Bypass -File scripts\backup\pull-shop-data.ps1 -Server root@pharmacy.metapharsic.cloud -Drive E:\ShopData

  Run it every day with Windows Task Scheduler. A day without the PC or the drive is fine: live keeps
  its data and the next run catches up.
  moved-*.gz hold old bills that are no longer on live. This script never deletes them.
#>
param(
  [Parameter(Mandatory)] [string] $Server,
  [Parameter(Mandatory)] [string] $Drive,
  [string] $Key = (Join-Path $HOME '.ssh/vps_key.pem'),
  [string] $RemoteDir = '/root/backups/shops',
  [int] $KeepFull = 30,
  [int] $MinFreeGB = 20
)
$ErrorActionPreference = 'Stop'

$root = [System.IO.Path]::GetPathRoot([System.IO.Path]::GetFullPath($Drive))
if (-not (Test-Path $root)) { throw "Drive $root is not connected" }
New-Item -ItemType Directory -Force -Path $Drive | Out-Null
$log = Join-Path $Drive 'pull-log.txt'
function Say([string] $text) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text"
  Write-Output $line
  Add-Content -Path $log -Value $line
}

$freeGB = [math]::Round(([System.IO.DriveInfo]::new($root)).AvailableFreeSpace / 1GB, 1)
if ($freeGB -lt $MinFreeGB) { Say "STOP: only $freeGB GB free on $root"; exit 1 }

$sshArgs = @('-i', $Key, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20')
# "<sha256> <shop>/<file>" for every finished file. No double quotes inside: Windows PowerShell 5 drops them.
$list = & ssh @sshArgs $Server "cd '$RemoteDir' && for f in */*.gz; do [ -f `$f.sha256 ] && echo `$(cat `$f.sha256) `$f; done; true"
if ($LASTEXITCODE -ne 0) { Say 'STOP: cannot reach the server'; exit 1 }

$copied = 0; $bad = 0
foreach ($line in $list) {
  # Names come from the server and are used in paths: accept only the shape we write.
  if ($line -notmatch '^([0-9a-f]{64}) ([A-Za-z0-9_-]+)/((?:moved|full)-\d{8}-\d{6}\.gz)$') { continue }
  $hash = $Matches[1]; $shop = $Matches[2]; $name = $Matches[3]
  $dir = Join-Path $Drive $shop
  $file = Join-Path $dir $name
  if (-not (Test-Path $file)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    & scp @sshArgs -q "${Server}:$RemoteDir/$shop/$name" "$file.part"
    if ($LASTEXITCODE -ne 0) { Say "FAILED to copy $shop/$name"; $bad++; continue }
    if ((Get-FileHash -Algorithm SHA256 -Path "$file.part").Hash.ToLower() -ne $hash) {
      Remove-Item "$file.part"; Say "BAD COPY $shop/$name, will try again next time"; $bad++; continue
    }
    Move-Item "$file.part" $file
    Say "Copied $shop/$name"; $copied++
  }
  if ($name -like 'moved-*') {
    # Measured again from the drive, so a file that went bad later is never confirmed.
    $onDrive = (Get-FileHash -Algorithm SHA256 -Path $file).Hash.ToLower()
    if ($onDrive -ne $hash) { Say "DAMAGED on the drive: $shop/$name. Get it again from the server."; $bad++; continue }
    & ssh @sshArgs $Server "echo $onDrive > '$RemoteDir/$shop/$name.copied'"
    if ($LASTEXITCODE -ne 0) { Say "Could not confirm $shop/$name"; $bad++ }
  }
}

# Whole-shop files repeat every night, so only the newest are kept. Old bills are in moved-*.gz.
Get-ChildItem -Path $Drive -Directory | ForEach-Object {
  Get-ChildItem -Path $_.FullName -Filter 'full-*.gz' | Sort-Object Name -Descending | Select-Object -Skip $KeepFull | Remove-Item
}
Say "Done: $copied new, $bad problem(s), $freeGB GB free"
if ($bad) { exit 1 }
