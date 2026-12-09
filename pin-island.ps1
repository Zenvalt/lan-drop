Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class IslandPin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public const uint SWP_SHOWWINDOW = 0x0040;
}
"@

$script:found = [IntPtr]::Zero

function Find-IslandWindow {
  $script:found = [IntPtr]::Zero
  $callback = [IslandPin+EnumWindowsProc] {
    param($hwnd, $lparam)
    if (-not [IslandPin]::IsWindowVisible($hwnd)) { return $true }
    $buf = New-Object System.Text.StringBuilder 256
    [void][IslandPin]::GetWindowText($hwnd, $buf, $buf.Capacity)
    $title = $buf.ToString()
    if ($title -like '*LAN//DROP Island*') {
      $script:found = $hwnd
      return $false
    }
    return $true
  }
  [void][IslandPin]::EnumWindows($callback, [IntPtr]::Zero)
  return $script:found
}

while ($true) {
  $hwnd = Find-IslandWindow
  if ($hwnd -ne [IntPtr]::Zero) {
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $w = 390
    $h = 360
    $x = [int]($screen.Left + ($screen.Width - $w) / 2)
    $y = $screen.Top + 6
    [void][IslandPin]::SetWindowPos($hwnd, [IslandPin]::HWND_TOPMOST, $x, $y, $w, $h, [IslandPin]::SWP_SHOWWINDOW)
  }
  Start-Sleep -Milliseconds 900
}
