param([string]$Server = 'http://localhost:3000')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$lib = Join-Path $PSScriptRoot 'lib\webview2-ready'
Add-Type -Path (Join-Path $lib 'Microsoft.Web.WebView2.Core.dll')
Add-Type -Path (Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll')

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NativeIslandWin {
  [DllImport("gdi32.dll")]
  public static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int w, int h);
  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint flags);
  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public const uint SWP_SHOWWINDOW = 0x0040;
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
  $info = Invoke-RestMethod "$Server/api/info" -TimeoutSec 5
  if ($info.urls -and $info.urls.Count -gt 0) { $base = $info.urls[0].url } else { $base = $Server }
} catch { $base = $Server }

$url = "$base/island.html?id=$([Uri]::EscapeDataString($id))&name=$([Uri]::EscapeDataString($name))&type=PC&server=$([Uri]::EscapeDataString($base))"

$smallW = 150
$smallH = 38
$bigW = 380
$bigH = 330

$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.BackColor = [Drawing.Color]::FromArgb(1, 1, 1)
$form.TransparencyKey = [Drawing.Color]::FromArgb(1, 1, 1)
$form.Text = 'LAN//DROP Island'

$script:offerOpen = $false
$script:lastSizeKey = ''

function Set-IslandSize([int]$w, [int]$h) {
  $key = "$w`x$h"
  if ($key -eq $script:lastSizeKey) { return }
  $script:lastSizeKey = $key

  $radius = if ($h -le $smallH + 2) { 19 } else { 28 }
  $form.Size = New-Object Drawing.Size($w, $h)
  try {
    $regionHandle = [NativeIslandWin]::CreateRoundRectRgn(0, 0, $w, $h, $radius, $radius)
    $form.Region = [Drawing.Region]::FromHrgn($regionHandle)
  } catch { }
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $x = [int]($screen.Left + ($screen.Width - $w) / 2)
  $y = $screen.Top + 6
  [void][NativeIslandWin]::SetWindowPos($form.Handle, [NativeIslandWin]::HWND_TOPMOST, $x, $y, $w, $h, [NativeIslandWin]::SWP_SHOWWINDOW)
}

Set-IslandSize $smallW $smallH

$web = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$web.Dock = [System.Windows.Forms.DockStyle]::Fill
$web.BackColor = [Drawing.Color]::FromArgb(1, 1, 1)
$form.Controls.Add($web)

$web.Add_WebMessageReceived({
  try {
    $raw = $args[1].WebMessageAsJson
  } catch {
    $raw = ''
  }
  Add-Content -Path (Join-Path $store 'native-island-messages.log') -Value "$(Get-Date -Format o)  RAW=$raw"
  $message = [string]$raw
  if ($message.StartsWith('"') -and $message.EndsWith('"')) {
    $message = $message.Substring(1, $message.Length - 2)
  }
  if ($message -eq 'open') {
    $script:offerOpen = $true
    Set-IslandSize $bigW $bigH
  } elseif ($message -eq 'close') {
    $script:offerOpen = $false
    Set-IslandSize $smallW $smallH
  }
})

# Hover detection lives in the host because transparent WebView2 windows
# don't reliably deliver mouseenter events to the page.
$hoverTimer = New-Object System.Windows.Forms.Timer
$hoverTimer.Interval = 120
$hoverTimer.Add_Tick({
  $pos = [System.Windows.Forms.Cursor]::Position
  $b = $form.Bounds
  $inside =
    $pos.X -ge $b.Left - 4 -and $pos.X -le $b.Right + 4 -and
    $pos.Y -ge $b.Top - 4 -and $pos.Y -le $b.Bottom + 4

  if ($inside -or $script:offerOpen) {
    Set-IslandSize $bigW $bigH
  } else {
    Set-IslandSize $smallW $smallH
  }
})
$hoverTimer.Start()

$userDataFolder = Join-Path $env:LOCALAPPDATA 'lan-drop-native-webview'
New-Item -ItemType Directory -Force -Path $userDataFolder | Out-Null

$environmentTask = [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::CreateAsync($null, $userDataFolder)
while (-not $environmentTask.IsCompleted) { Start-Sleep -Milliseconds 20 }
$webEnvironment = $environmentTask.GetAwaiter().GetResult()
$task = $web.EnsureCoreWebView2Async($webEnvironment)

while ($task.Status -ne [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
  if ($task.IsFaulted) {
    Add-Content -Path (Join-Path $store 'native-island-error.log') -Value "$(Get-Date -Format o)  $($task.Exception.Message)"
    throw $task.Exception
  }
  [System.Windows.Forms.Application]::DoEvents()
  Start-Sleep -Milliseconds 20
}

try {
  $web.CoreWebView2.DefaultBackgroundColor = [Drawing.Color]::FromArgb(0, 0, 0, 0)
} catch { }

$web.CoreWebView2.Navigate($url)

$form.Add_Shown({ $form.Activate() })
[System.Windows.Forms.Application]::Run($form)
