Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class IslandKeep {
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public const uint SWP_SHOWWINDOW = 0x0040;
  public const uint WM_CLOSE = 0x0010;
}
"@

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
  $info = Invoke-RestMethod 'http://localhost:3000/api/info' -TimeoutSec 5
  if ($info.urls -and $info.urls.Count -gt 0) { $base = $info.urls[0].url } else { $base = 'http://localhost:3000' }
} catch { $base = 'http://localhost:3000' }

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

$profile = Join-Path $env:LOCALAPPDATA 'lan-drop-island-app'
New-Item -ItemType Directory -Force -Path $profile | Out-Null

function Find-IslandWindow {
  $found = [IntPtr]::Zero
  $callback = [IslandKeep+EnumWindowsProc] {
    param($hwnd, $lparam)
    if (-not [IslandKeep]::IsWindowVisible($hwnd)) { return $true }
    $buf = New-Object System.Text.StringBuilder 256
    [void][IslandKeep]::GetWindowText($hwnd, $buf, $buf.Capacity)
    $title = $buf.ToString()
    if ($title -like 'LAN//DROP Island*' -and $title -like '*Google Chrome*') {
      [void][IslandKeep]::PostMessage($hwnd, [IslandKeep]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
      return $true
    }
    if ($title -like 'LAN//DROP Island*') {
      $script:found = $hwnd
      return $false
    }
    return $true
  }
  $script:found = [IntPtr]::Zero
  [void][IslandKeep]::EnumWindows($callback, [IntPtr]::Zero)
  return $script:found
}

$smallW = 150
$smallH = 38
$bigW = 380
$bigH = 330
$script:lastSize = ''

function Start-IslandWindow {
  if (-not $chrome) { return }
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $x = [int]($screen.Left + ($screen.Width - $bigW) / 2)
  $y = $screen.Top + 6
  $arguments = @(
    "--user-data-dir=$profile",
    "--app=$url",
    "--window-size=$bigW,$bigH",
    "--window-position=$x,$y",
    '--no-first-run',
    '--disable-features=TranslateUI'
  )
  Start-Process -FilePath $chrome -ArgumentList $arguments -WindowStyle Normal
}

function Test-PendingOffer {
  try {
    $response = Invoke-RestMethod "$base/api/offers?client=$([Uri]::EscapeDataString($id))" -TimeoutSec 2
    $found = @($response.offers | Where-Object { $_.to -eq $id })
    return $found.Count -gt 0
  } catch { return $false }
}

function Stop-StaleIslandChrome {
  Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" |
    Where-Object { $_.CommandLine -like "*$profile*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 600
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $profile
  New-Item -ItemType Directory -Force -Path $profile | Out-Null
}

Stop-StaleIslandChrome
Start-Sleep -Milliseconds 500
Start-IslandWindow

# Give Chrome time to create its window before deciding it failed.
$script:missingSince = Get-Date

while ($true) {
  $hwnd = Find-IslandWindow

  if ($hwnd -eq [IntPtr]::Zero) {
    if (((Get-Date) - $script:missingSince).TotalSeconds -gt 8) {
      Stop-StaleIslandChrome
      Start-Sleep -Milliseconds 500
      Start-IslandWindow
      $script:missingSince = Get-Date
    }
  } else {
    $script:missingSince = Get-Date
    $rect = New-Object 'IslandKeep+RECT'
    [void][IslandKeep]::GetWindowRect($hwnd, [ref]$rect)
    $pos = [System.Windows.Forms.Cursor]::Position
    $inside =
      $pos.X -ge $rect.Left - 4 -and $pos.X -le $rect.Right + 4 -and
      $pos.Y -ge $rect.Top - 4 -and $pos.Y -le $rect.Bottom + 4

    if ($inside -or (Test-PendingOffer)) {
      $w = $bigW
      $h = $bigH
    } else {
      $w = $smallW
      $h = $smallH
    }

    $sizeKey = "$w`x$h"
    if ($sizeKey -ne $script:lastSize) {
      $script:lastSize = $sizeKey
      $screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
      $x = [int]($screen.Left + ($screen.Width - $w) / 2)
      $y = $screen.Top + 6
      [void][IslandKeep]::SetWindowPos($hwnd, [IslandKeep]::HWND_TOPMOST, $x, $y, $w, $h, [IslandKeep]::SWP_SHOWWINDOW)
    }
  }

  Start-Sleep -Milliseconds 250
}
