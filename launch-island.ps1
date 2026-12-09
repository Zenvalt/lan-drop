param([string]$Server = 'http://localhost:3000')

$ErrorActionPreference = 'Stop'

$store = Join-Path $env:APPDATA 'lan-drop'
New-Item -ItemType Directory -Force -Path $store | Out-Null
$idPath = Join-Path $store 'island-device.json'

if (Test-Path $idPath) {
  try { $saved = Get-Content $idPath -Raw | ConvertFrom-Json } catch { $saved = $null }
} else { $saved = $null }

if ($saved -and $saved.id) {
  $id = $saved.id
  $name = if ($saved.name) { $saved.name } else { 'PC' }
} else {
  $id = [guid]::NewGuid().ToString('N')
  $name = 'PC'
  [pscustomobject]@{ id = $id; name = $name } | ConvertTo-Json | Set-Content $idPath
}

try {
  $info = Invoke-RestMethod "$Server/api/info" -TimeoutSec 5
  if ($info.urls -and $info.urls.Count -gt 0) {
    $base = $info.urls[0].url
  } else {
    $base = $Server
  }
} catch {
  $base = $Server
}

$url = "$base/island.html?id=$([Uri]::EscapeDataString($id))&name=$([Uri]::EscapeDataString($name))&type=PC&server=$([Uri]::EscapeDataString($base))"

$chromeCandidates = @(
  (Join-Path ${env:ProgramFiles} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
)
$chrome = $null
foreach ($candidate in $chromeCandidates) {
  if ($candidate -and (Test-Path $candidate)) { $chrome = $candidate; break }
}

if (-not $chrome) {
  Start-Process $url
  Write-Output "Chrome not found; opened the island in your default browser: $url"
  exit 0
}

$profile = Join-Path $env:LOCALAPPDATA 'lan-drop-island-chrome'
New-Item -ItemType Directory -Force -Path $profile | Out-Null

Add-Type -AssemblyName System.Windows.Forms
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$x = [int]($screen.Left + ($screen.Width - 390) / 2)
$y = $screen.Top + 6

$arguments = @(
  "--user-data-dir=$profile",
  '--app=' + $url,
  '--window-size=390,360',
  "--window-position=$x,$y",
  '--no-first-run',
  '--disable-features=TranslateUI'
)

Start-Process -FilePath $chrome -ArgumentList $arguments

$pinScript = Join-Path $PSScriptRoot 'pin-island.ps1'
Start-Process -FilePath 'powershell.exe' `
  -ArgumentList '-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',"`"$pinScript`"" `
  -WorkingDirectory $PSScriptRoot -WindowStyle Hidden

Write-Output "Island launched: $url"
