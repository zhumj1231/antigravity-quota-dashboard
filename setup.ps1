param(
  [string]$DeviceName = $env:COMPUTERNAME,
  [string]$SyncDir = "",
  [switch]$NoStatusLine,
  [switch]$NoSync
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$nodeArgs = @((Join-Path $scriptDir "setup.mjs"), "--device", $DeviceName)
if ($SyncDir) { $nodeArgs += @("--sync-dir", $SyncDir) }
if ($NoStatusLine) { $nodeArgs += "--no-statusline" }
if ($NoSync) { $nodeArgs += "--no-sync" }

node @nodeArgs
