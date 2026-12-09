param(
  [string]$Server = 'http://localhost:3000',
  [string]$Name = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinApi {
  [DllImport("gdi32.dll")]
  public static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height);
}
"@

$script:Server = $Server.TrimEnd('/')

$store = Join-Path $env:APPDATA 'lan-drop'
New-Item -ItemType Directory -Force -Path $store | Out-Null
$idPath = Join-Path $store 'island-device.json'
$errorLog = Join-Path $store 'island-error.log'

function Log-IslandError([string]$message) {
  try { Add-Content -Path $errorLog -Value "$(Get-Date -Format o)  $message" } catch { }
}

function Get-IslandIdentity {
  if (Test-Path $idPath) {
    try {
      $saved = Get-Content $idPath -Raw | ConvertFrom-Json
      if ($saved.id -and $saved.name) { return $saved }
    } catch { }
  }
  $fresh = [pscustomobject]@{ id = [guid]::NewGuid().ToString('N'); name = 'PC' }
  $fresh | ConvertTo-Json | Set-Content $idPath
  return $fresh
}

function Save-IslandIdentity {
  [pscustomobject]@{ id = $script:Id; name = $script:Name } | ConvertTo-Json | Set-Content $idPath
}

function Get-JoinUrl {
  try {
    $info = Invoke-RestMethod "$script:Server/api/info" -TimeoutSec 4
    if ($info.urls -and $info.urls.Count -gt 0) {
      return $info.urls[0].url
    }
  } catch { }
  return $script:Server
}

$identity = Get-IslandIdentity
$script:Id = $identity.id
$script:Name = if ($Name) { $Name } else { $identity.name }
$script:JoinUrl = Get-JoinUrl
$script:Devices = @()
$script:Expanded = $false
$script:View = 'share'
$script:pulse = 0
$script:draggingFile = $false
$script:dropHandled = $false
$script:currentOffer = $null

Save-IslandIdentity
try { Start-Process $script:JoinUrl } catch { }

# --- Palette -----------------------------------------------------------------

$black = [Drawing.Color]::FromArgb(4, 8, 10)
$glass = [Drawing.Color]::FromArgb(10, 20, 24)
$acid  = [Drawing.Color]::FromArgb(183, 255, 59)
$ink   = [Drawing.Color]::FromArgb(245, 250, 248)
$muted = [Drawing.Color]::FromArgb(150, 170, 170)
$mono  = New-Object Drawing.Font('Segoe UI', 9, [Drawing.FontStyle]::Bold)
$big   = New-Object Drawing.Font('Consolas', 20, [Drawing.FontStyle]::Bold)

function Get-DeviceIcon([string]$type) {
  $phone = [char]::ConvertFromUtf32(0x1F4F1)
  $laptop = [char]::ConvertFromUtf32(0x1F4BB)
  switch ($type) {
    'PHONE'   { return $phone }
    'IPHONE'  { return $phone }
    'TABLET'  { return $phone }
    'MACBOOK' { return $laptop }
    'MAC'     { return $laptop }
    'LINUX'   { return $laptop }
    default   { return $laptop }
  }
}

function Add-GlassPaint([System.Windows.Forms.Control]$control) {
  # Solid glass-like styling. Kept simple to avoid WinForms paint crashes.
  $control.BackColor = [Drawing.Color]::FromArgb(10, 20, 24)
}

function Set-Round([System.Windows.Forms.Control]$control, [int]$radius) {
  try {
    $handle = [WinApi]::CreateRoundRectRgn(0, 0, $control.Width, $control.Height, $radius, $radius)
    $control.Region = [Drawing.Region]::FromHrgn($handle)
  } catch { }
}

# --- Form --------------------------------------------------------------------

$compactW = 150
$compactH = 38
$expandedW = 380
$expandedH = 320

$form = New-Object System.Windows.Forms.Form
$global:IslandForm = $form
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.AllowDrop = $true
$form.BackColor = $black
$form.TransparencyKey = $black
$form.Size = New-Object Drawing.Size($compactW, $compactH)

$script:curW = $compactW
$script:curH = $compactH
$script:targetW = $compactW
$script:targetH = $compactH

function Set-IslandShape([int]$width, [int]$height, [int]$radius) {
  $form.Size = New-Object Drawing.Size($width, $height)
  try {
    $handle = [WinApi]::CreateRoundRectRgn(0, 0, $width, $height, $radius, $radius)
    $form.Region = [Drawing.Region]::FromHrgn($handle)
  } catch { }
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.Left = [int]($area.Left + ($area.Width - $width) / 2)
  $form.Top = $area.Top + 8
}

Set-IslandShape $compactW $compactH 19

$body = New-Object System.Windows.Forms.Panel
$body.Dock = [System.Windows.Forms.DockStyle]::Fill
$body.BackColor = $black
$form.Controls.Add($body)

# Compact black pill: only a small green sensor dot, like the iPhone island.
$compact = New-Object System.Windows.Forms.Panel
$global:IslandCompact = $compact
$compact.Dock = [System.Windows.Forms.DockStyle]::Fill
$compact.BackColor = $glass
Add-GlassPaint $compact
$body.Controls.Add($compact)

$dot = New-Object System.Windows.Forms.Panel
$dot.Size = New-Object Drawing.Size(9, 9)
$dot.Left = [int](($compactW - 9) / 2)
$dot.Top = [int](($compactH - 9) / 2)
$dot.BackColor = $acid
Set-Round $dot 5
$compact.Controls.Add($dot)
$global:IslandDot = $dot

# Expanded share view.
$expanded = New-Object System.Windows.Forms.Panel
$global:IslandExpanded = $expanded
$expanded.Dock = [System.Windows.Forms.DockStyle]::Fill
$expanded.BackColor = $glass
Add-GlassPaint $expanded
$expanded.Visible = $false
$body.Controls.Add($expanded)

$grip = New-Object System.Windows.Forms.Panel
$grip.Size = New-Object Drawing.Size(34, 4)
$grip.Left = [int](($expandedW - 34) / 2)
$grip.Top = 8
$grip.BackColor = $acid
Set-Round $grip 3
$expanded.Controls.Add($grip)

$lblShare = New-Object System.Windows.Forms.Label
$lblShare.Text = 'SHARE WITH  /  ALL DEVICES'
$lblShare.ForeColor = $acid
$lblShare.Font = $mono
$lblShare.AutoSize = $true
$lblShare.Left = 16
$lblShare.Top = 22
$expanded.Controls.Add($lblShare)

$btnX = New-Object System.Windows.Forms.Button
$btnX.Text = 'X'
$btnX.Size = New-Object Drawing.Size(26, 26)
$btnX.Left = $expandedW - 38
$btnX.Top = 18
$btnX.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnX.BackColor = [Drawing.Color]::FromArgb(6, 16, 9)
$btnX.ForeColor = $ink
$btnX.Font = $mono
$btnX.Add_Click({ Close-Island })
Set-Round $btnX 13
$expanded.Controls.Add($btnX)

$devicePanel = New-Object System.Windows.Forms.Panel
$global:IslandDevicePanel = $devicePanel
$devicePanel.Size = New-Object Drawing.Size(348, 160)
$devicePanel.Left = 16
$devicePanel.Top = 52
$devicePanel.AutoScroll = $true
$expanded.Controls.Add($devicePanel)

$btnSend = New-Object System.Windows.Forms.Button
$btnSend.Text = 'SEND'
$btnSend.Size = New-Object Drawing.Size(86, 30)
$btnSend.Left = 16
$btnSend.Top = 222
$btnSend.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnSend.BackColor = $acid
$btnSend.ForeColor = [Drawing.Color]::FromArgb(5, 5, 5)
$btnSend.Font = $mono
$btnSend.Add_Click({
  $dialog = New-Object System.Windows.Forms.OpenFileDialog
  $dialog.Multiselect = $true
  $dialog.Title = 'Pick files to share with everyone'
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Send-Files @($dialog.FileNames)
  }
})
Set-Round $btnSend 15
$expanded.Controls.Add($btnSend)

$btnAddBig = New-Object System.Windows.Forms.Button
$btnAddBig.Text = '+ ADD DEVICE'
$btnAddBig.Size = New-Object Drawing.Size(124, 30)
$btnAddBig.Left = 110
$btnAddBig.Top = 222
$btnAddBig.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnAddBig.BackColor = [Drawing.Color]::FromArgb(6, 16, 9)
$btnAddBig.ForeColor = $acid
$btnAddBig.Font = $mono
$btnAddBig.Add_Click({ Show-AddView })
Set-Round $btnAddBig 15
$expanded.Controls.Add($btnAddBig)

$lblHint = New-Object System.Windows.Forms.Label
$global:IslandHint = $lblHint
$lblHint.Text = 'DROP FILES HERE TO SEND'
$lblHint.ForeColor = $muted
$lblHint.Font = $mono
$lblHint.AutoSize = $true
$lblHint.Left = 16
$lblHint.Top = 266
$expanded.Controls.Add($lblHint)

$statusDot = New-Object System.Windows.Forms.Panel
$statusDot.Size = New-Object Drawing.Size(7, 7)
$statusDot.Left = 8
$statusDot.Top = 26
$statusDot.BackColor = $acid
Set-Round $statusDot 4
$expanded.Controls.Add($statusDot)

# Incoming offer view (shown over the share view).
$offerPanel = New-Object System.Windows.Forms.Panel
$global:IslandOfferPanel = $offerPanel
$offerPanel.Dock = [System.Windows.Forms.DockStyle]::Fill
$offerPanel.BackColor = $glass
Add-GlassPaint $offerPanel
$offerPanel.Visible = $false
$expanded.Controls.Add($offerPanel)

$lblOfferTitle = New-Object System.Windows.Forms.Label
$lblOfferTitle.Text = 'INCOMING FILE'
$lblOfferTitle.ForeColor = $acid
$lblOfferTitle.Font = $mono
$lblOfferTitle.AutoSize = $true
$lblOfferTitle.Left = 18
$lblOfferTitle.Top = 24
$offerPanel.Controls.Add($lblOfferTitle)

$lblOfferFrom = New-Object System.Windows.Forms.Label
$global:IslandOfferFrom = $lblOfferFrom
$lblOfferFrom.ForeColor = $muted
$lblOfferFrom.Font = $mono
$lblOfferFrom.AutoSize = $true
$lblOfferFrom.Left = 18
$lblOfferFrom.Top = 58
$offerPanel.Controls.Add($lblOfferFrom)

$lblOfferName = New-Object System.Windows.Forms.Label
$global:IslandOfferName = $lblOfferName
$lblOfferName.ForeColor = $ink
$lblOfferName.Font = New-Object Drawing.Font('Segoe UI', 13, [Drawing.FontStyle]::Bold)
$lblOfferName.MaximumSize = New-Object Drawing.Size(340, 60)
$lblOfferName.Left = 18
$lblOfferName.Top = 88
$offerPanel.Controls.Add($lblOfferName)

$btnAccept = New-Object System.Windows.Forms.Button
$btnAccept.Text = 'ACCEPT'
$btnAccept.Size = New-Object Drawing.Size(110, 34)
$btnAccept.Left = 18
$btnAccept.Top = 180
$btnAccept.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnAccept.BackColor = $acid
$btnAccept.ForeColor = [Drawing.Color]::FromArgb(5, 5, 5)
$btnAccept.Font = $mono
$btnAccept.Add_Click({ Resolve-CurrentOffer $true })
Set-Round $btnAccept 17
$offerPanel.Controls.Add($btnAccept)

$btnDecline = New-Object System.Windows.Forms.Button
$btnDecline.Text = 'DECLINE'
$btnDecline.Size = New-Object Drawing.Size(110, 34)
$btnDecline.Left = 142
$btnDecline.Top = 180
$btnDecline.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnDecline.BackColor = [Drawing.Color]::FromArgb(10, 20, 24)
$btnDecline.ForeColor = $ink
$btnDecline.Font = $mono
$btnDecline.Add_Click({ Resolve-CurrentOffer $false })
Set-Round $btnDecline 17
$offerPanel.Controls.Add($btnDecline)

# Add-device view.
$addView = New-Object System.Windows.Forms.Panel
$global:IslandAdd = $addView
$addView.Dock = [System.Windows.Forms.DockStyle]::Fill
$addView.BackColor = $glass
Add-GlassPaint $addView
$addView.Visible = $false
$body.Controls.Add($addView)

$lblAddTitle = New-Object System.Windows.Forms.Label
$lblAddTitle.Text = 'ADD A DEVICE'
$lblAddTitle.ForeColor = $acid
$lblAddTitle.Font = $mono
$lblAddTitle.AutoSize = $true
$lblAddTitle.Left = 16
$lblAddTitle.Top = 16
$addView.Controls.Add($lblAddTitle)

$lblAddCode = New-Object System.Windows.Forms.Label
$lblAddCode.Text = 'NO CODE NEEDED'
$lblAddCode.ForeColor = $acid
$lblAddCode.Font = $mono
$lblAddCode.AutoSize = $true
$lblAddCode.Left = 16
$lblAddCode.Top = 46
$addView.Controls.Add($lblAddCode)

$lblAddLink = New-Object System.Windows.Forms.Label
$lblAddLink.Text = $script:JoinUrl
$lblAddLink.ForeColor = $muted
$lblAddLink.Font = $mono
$lblAddLink.MaximumSize = New-Object Drawing.Size(348, 30)
$lblAddLink.AutoEllipsis = $true
$lblAddLink.Left = 16
$lblAddLink.Top = 78
$addView.Controls.Add($lblAddLink)

$btnCopy = New-Object System.Windows.Forms.Button
$btnCopy.Text = 'COPY LINK'
$btnCopy.Size = New-Object Drawing.Size(100, 28)
$btnCopy.Left = 16
$btnCopy.Top = 112
$btnCopy.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnCopy.BackColor = [Drawing.Color]::FromArgb(6, 16, 9)
$btnCopy.ForeColor = $acid
$btnCopy.Font = $mono
$btnCopy.Add_Click({
  try { Set-Clipboard -Value $script:JoinUrl; $global:IslandHint.Text = 'LINK COPIED' } catch { }
})
Set-Round $btnCopy 14
$addView.Controls.Add($btnCopy)

$lblName = New-Object System.Windows.Forms.Label
$lblName.Text = 'THIS PC NAME'
$lblName.ForeColor = $muted
$lblName.Font = $mono
$lblName.AutoSize = $true
$lblName.Left = 16
$lblName.Top = 152
$addView.Controls.Add($lblName)

$txtName = New-Object System.Windows.Forms.TextBox
$global:IslandNameBox = $txtName
$txtName.Text = $script:Name
$txtName.Size = New-Object Drawing.Size(170, 26)
$txtName.Left = 16
$txtName.Top = 172
$txtName.BackColor = [Drawing.Color]::FromArgb(14, 38, 20)
$txtName.ForeColor = $ink
$txtName.Font = $mono
$addView.Controls.Add($txtName)

$btnSave = New-Object System.Windows.Forms.Button
$btnSave.Text = 'SAVE'
$btnSave.Size = New-Object Drawing.Size(80, 28)
$btnSave.Left = 194
$btnSave.Top = 171
$btnSave.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnSave.BackColor = $acid
$btnSave.ForeColor = [Drawing.Color]::FromArgb(5, 5, 5)
$btnSave.Font = $mono
$btnSave.Add_Click({
  $typed = $global:IslandNameBox.Text.Trim().ToUpper()
  if ($typed) { $script:Name = $typed; Save-IslandIdentity }
  Show-ShareView
})
Set-Round $btnSave 14
$addView.Controls.Add($btnSave)

$btnBack = New-Object System.Windows.Forms.Button
$btnBack.Text = 'BACK'
$btnBack.Size = New-Object Drawing.Size(80, 28)
$btnBack.Left = 16
$btnBack.Top = 212
$btnBack.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnBack.BackColor = [Drawing.Color]::FromArgb(6, 16, 9)
$btnBack.ForeColor = $ink
$btnBack.Font = $mono
$btnBack.Add_Click({ Show-ShareView })
Set-Round $btnBack 14
$addView.Controls.Add($btnBack)

# --- Expand / collapse animation ---------------------------------------------

function Set-Target([int]$width, [int]$height) {
  $script:targetW = $width
  $script:targetH = $height
}

function Expand-Island {
  if ($script:View -eq 'add') {
    Set-Target 380 250
  } else {
    Set-Target $expandedW $expandedH
  }
  Rebuild-DeviceList
}

function Collapse-Island {
  Set-Target $compactW $compactH
  $script:View = 'share'
}

function Close-Island {
  try { $global:IslandForm.Close() } catch { }
}

$anim = New-Object System.Windows.Forms.Timer
$anim.Interval = 12
$anim.Add_Tick({
  if ($script:curW -eq $script:targetW -and $script:curH -eq $script:targetH) { return }

  $dx = $script:targetW - $script:curW
  $dy = $script:targetH - $script:curH
  $sx = if ([Math]::Abs($dx) -lt 1) { 0 } elseif ($dx -gt 0) { 1 } else { -1 }
  $sy = if ([Math]::Abs($dy) -lt 1) { 0 } elseif ($dy -gt 0) { 1 } else { -1 }

  $stepX = [Math]::Max(1, [int][Math]::Ceiling([Math]::Abs($dx) / 8))
  $stepY = [Math]::Max(1, [int][Math]::Ceiling([Math]::Abs($dy) / 8))

  $script:curW += $sx * [Math]::Min($stepX, [Math]::Abs($dx))
  $script:curH += $sy * [Math]::Min($stepY, [Math]::Abs($dy))

  $progress = 0
  if ($expandedH - $compactH -ne 0) {
    $progress = ($script:curH - $compactH) / ($expandedH - $compactH)
  }
  if ($progress -lt 0) { $progress = 0 }
  if ($progress -gt 1) { $progress = 1 }
  $radius = [int](19 + (26 - 19) * $progress)

  Set-IslandShape $script:curW $script:curH $radius

  if ($progress -gt 0.12) {
    $global:IslandCompact.Visible = $false
    if ($script:View -eq 'add') {
      $global:IslandAdd.Visible = $true
      $global:IslandExpanded.Visible = $false
    } else {
      $global:IslandExpanded.Visible = $true
      $global:IslandAdd.Visible = $false
    }
  } else {
    $global:IslandCompact.Visible = $true
    $global:IslandExpanded.Visible = $false
    $global:IslandAdd.Visible = $false
  }
})
$anim.Start()

# Hover monitor: expand when the pointer is inside, shrink when it leaves.
$hover = New-Object System.Windows.Forms.Timer
$hover.Interval = 80
$hover.Add_Tick({
  if ($script:draggingFile -or $script:currentOffer) { return }

  $pos = [System.Windows.Forms.Cursor]::Position
  $b = $global:IslandForm.Bounds
  $inside =
    $pos.X -ge $b.Left - 4 -and $pos.X -le $b.Right + 4 -and
    $pos.Y -ge $b.Top - 4 -and $pos.Y -le $b.Bottom + 4

  if ($inside) {
    Expand-Island
  } else {
    Collapse-Island
  }
})
$hover.Start()

# --- Views -------------------------------------------------------------------

function Show-AddView {
  $script:View = 'add'
  $global:IslandAdd.Visible = $true
  $global:IslandExpanded.Visible = $false
  $global:IslandNameBox.Text = $script:Name
  Set-Target 380 250
}

function Show-ShareView {
  $script:View = 'share'
  $global:IslandAdd.Visible = $false
  $global:IslandExpanded.Visible = $true
  Rebuild-DeviceList
  Set-Target $expandedW $expandedH
}

function Rebuild-DeviceList {
  $global:IslandDevicePanel.Controls.Clear()
  $top = 4

  foreach ($device in $script:Devices) {
    $isSelf = $device.id -eq $script:Id
    $state = if ($device.online) { "$($device.type) / ONLINE" } else { 'OFFLINE' }
    $icon = Get-DeviceIcon $device.type
    $labelText = if ($isSelf) { "$icon $($device.label) (YOU)  [$state]" } else { "$icon $($device.label)  [$state]" }

    $label = New-Object System.Windows.Forms.Label
    $label.Text = $labelText
    $label.ForeColor = if ($device.online) { $ink } else { $muted }
    $label.Font = $mono
    $label.AutoSize = $true
    $label.Left = 8
    $label.Top = $top
    $label.AllowDrop = -not $isSelf

    if (-not $isSelf) {
      $targetId = $device.id
      $label.Add_DragEnter({
        if ($_.Data.GetDataPresent([System.Windows.Forms.DataFormats]::FileDrop)) {
          $_.Effect = [System.Windows.Forms.DragDropEffects]::Copy
          $this.BackColor = [Drawing.Color]::FromArgb(30, 60, 40)
        }
      })
      $label.Add_DragLeave({ $this.BackColor = [Drawing.Color]::Transparent })
      $label.Add_DragDrop({
        $this.BackColor = [Drawing.Color]::Transparent
        $dropped = $_.Data.GetData([System.Windows.Forms.DataFormats]::FileDrop)
        if ($dropped) {
          $script:dropHandled = $true
          Send-OfferTo $targetId @($dropped)
        }
      })
    }

    $global:IslandDevicePanel.Controls.Add($label)
    $top += 26
  }

  if ($top -eq 4) {
    $empty = New-Object System.Windows.Forms.Label
    $empty.Text = 'NO DEVICES YET'
    $empty.ForeColor = $muted
    $empty.Font = $mono
    $empty.Left = 8
    $empty.Top = 6
    $global:IslandDevicePanel.Controls.Add($empty)
  }
}

# --- Sending -----------------------------------------------------------------

function Send-FileTo([string]$path) {
  $bytes = [IO.File]::ReadAllBytes($path)
  $fileName = [Uri]::EscapeDataString([IO.Path]::GetFileName($path))
  $url = "$script:Server/api/upload?name=$fileName&type=application/octet-stream"
  $headers = @{
    'x-client-id'    = $script:Id
    'x-client-label' = $script:Name
    'x-upload-id'    = [guid]::NewGuid().ToString('N')
  }
  Invoke-RestMethod -Uri $url -Method Post -Body $bytes `
    -ContentType 'application/octet-stream' -Headers $headers -TimeoutSec 300
}

function Send-Files([string[]]$files) {
  foreach ($path in $files) {
    try {
      Send-FileTo $path
      $global:IslandHint.Text = "SENT $([IO.Path]::GetFileName($path)) TO EVERYONE"
    } catch {
      $global:IslandHint.Text = 'UPLOAD FAILED'
    }
  }

  if ($files.Count -gt 0) { Collapse-Island }
}

function Send-OfferTo([string]$targetId, [string[]]$files) {
  foreach ($path in $files) {
    try {
      $bytes = [IO.File]::ReadAllBytes($path)
      $fileName = [Uri]::EscapeDataString([IO.Path]::GetFileName($path))
      $url = "$script:Server/api/offer?to=$([Uri]::EscapeDataString($targetId))&name=$fileName&type=application/octet-stream"
      $headers = @{
        'x-client-id'    = $script:Id
        'x-client-label' = $script:Name
      }
      $null = Invoke-RestMethod -Uri $url -Method Post -Body $bytes `
        -ContentType 'application/octet-stream' -Headers $headers -TimeoutSec 300
      $global:IslandHint.Text = "OFFER SENT: $([IO.Path]::GetFileName($path))"
    } catch {
      $global:IslandHint.Text = 'OFFER FAILED'
    }
  }
}

function Resolve-CurrentOffer([bool]$accept) {
  $offer = $script:currentOffer
  if (-not $offer) { return }

  $action = if ($accept) { 'accept' } else { 'decline' }
  try {
    $null = Invoke-RestMethod `
      "$script:Server/api/offers/$($offer.id)/$action" -Method Post `
      -Headers @{ 'x-client-id' = $script:Id } -TimeoutSec 10
    $global:IslandHint.Text = if ($accept) { 'FILE ACCEPTED' } else { 'FILE DECLINED' }
  } catch {
    $global:IslandHint.Text = 'COULD NOT RESPOND'
  }

  $script:currentOffer = $null
  $global:IslandOfferPanel.Visible = $false
}

# --- Drag and drop -----------------------------------------------------------

$form.Add_DragEnter({
  if ($_.Data.GetDataPresent([System.Windows.Forms.DataFormats]::FileDrop)) {
    $_.Effect = [System.Windows.Forms.DragDropEffects]::Copy
    $script:draggingFile = $true
    $script:View = 'share'
    $global:IslandAdd.Visible = $false
    $global:IslandExpanded.Visible = $true
    Set-Target $expandedW $expandedH
  }
})

$form.Add_DragOver({
  if ($_.Data.GetDataPresent([System.Windows.Forms.DataFormats]::FileDrop)) {
    $_.Effect = [System.Windows.Forms.DragDropEffects]::Copy
  }
})

$form.Add_DragLeave({
  if (-not $global:IslandForm.Bounds.Contains([System.Windows.Forms.Cursor]::Position)) {
    $script:draggingFile = $false
    Collapse-Island
  }
})

$form.Add_DragDrop({
  $script:draggingFile = $false
  if ($script:dropHandled) {
    $script:dropHandled = $false
    Collapse-Island
    return
  }
  $dropped = $_.Data.GetData([System.Windows.Forms.DataFormats]::FileDrop)
  if ($dropped) { Send-Files @($dropped) }
})

# --- Presence ----------------------------------------------------------------

$presence = New-Object System.Windows.Forms.Timer
$presence.Interval = 2000
$presence.Add_Tick({
  try {
    $id = [Uri]::EscapeDataString($script:Id)
    $label = [Uri]::EscapeDataString($script:Name)
    $null = Invoke-RestMethod `
      "$script:Server/api/register?id=$id&label=$label&type=PC" `
      -Method Post -TimeoutSec 4

    $response = Invoke-RestMethod `
      "$script:Server/api/devices" -TimeoutSec 4
    $script:Devices = @($response.devices)

    $script:pulse = ($script:pulse + 1) % 2
    $global:IslandDot.BackColor = if ($script:pulse -eq 0) { $acid } else { [Drawing.Color]::FromArgb(70, 130, 55) }
    $statusDot.BackColor = $global:IslandDot.BackColor

    $offers = Invoke-RestMethod `
      "$script:Server/api/offers?client=$id" -TimeoutSec 4
    $incoming = @($offers.offers | Where-Object { $_.to -eq $script:Id })

    if ($incoming.Count -gt 0 -and -not $script:currentOffer) {
      $script:currentOffer = $incoming[0]
      $global:IslandOfferFrom.Text = "FROM $($script:currentOffer.fromLabel)"
      $global:IslandOfferName.Text = "$($script:currentOffer.name)  /  $([math]::Round($script:currentOffer.size / 1KB, 1)) KB"
      $global:IslandOfferPanel.Visible = $true
      $script:View = 'share'
      $global:IslandAdd.Visible = $false
      $global:IslandExpanded.Visible = $true
      Set-Target $expandedW $expandedH
    } elseif ($incoming.Count -eq 0 -and $script:currentOffer) {
      $script:currentOffer = $null
      $global:IslandOfferPanel.Visible = $false
    }

    if ($script:View -eq 'share' -and $global:IslandExpanded.Visible -and -not $global:IslandOfferPanel.Visible) {
      Rebuild-DeviceList
    }
  } catch { }
})
$presence.Start()

$form.Add_Shown({ $form.Activate() })

try {
  [System.Windows.Forms.Application]::Run($form)
} catch {
  Log-IslandError $_.Exception.Message
  throw
}
