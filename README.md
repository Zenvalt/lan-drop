# LAN//DROP

**Website:** https://landrop-app.netlify.app
**Source:** https://github.com/Zenvalt/lan-drop
**Downloads:** https://github.com/Zenvalt/lan-drop/releases/tag/v1.0.0


A tiny local file-sharing site with a brutalist green UI and a light/dark switch.
Run it on one computer, then open it on your phone, tablet, or another computer
on the **same WiFi**. There are no room codes or pairing — everyone on the WiFi
sees the same shared file space.

Files are relayed through the host computer and stored in `uploads/`. Nothing is
sent to a cloud service.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

**Windows:** double-click `start.bat`.

**Terminal:**

```bat
cd lan-drop
npm start
```

Or just `node server.js`.

Then open **http://localhost:3000** on the host computer.

## React desktop app (no browser)

A full React + Electron desktop app is included. It uses the same server, the
same shared file space, and the same brutalist theme as the website — but runs
in its own window with native file dialogs.

**Windows:** double-click **`start-react-app.bat`**. It builds the React app and
opens the desktop window. If the Node server is not already running, the app
starts it automatically (and leaves it running so phones can keep sharing).

From a terminal:

```bat
npm run react:app
```

Other commands:

```bat
npm run react:build     :: build the React app once
npm run react:watch     :: rebuild on change
npm run react:app:dev   :: launch without rebuilding
npm run react:dev       :: browser dev server at http://localhost:5173
```

Notes:

- Drag files onto the drop zone, or use **BROWSE FILES** / **BROWSE FOLDER**.
  Large files stream straight from disk — they are not held in browser memory.
- **SAVE** on a file opens a native Save As dialog.
- The gear button (top right) renames this PC and changes the server address.
  Use the PC's LAN address if the server runs on another computer.
- Files, peers, and status update live over Server-Sent Events, just like the
  website.
- `F5` / `Ctrl+R` reloads the window; `Ctrl+Shift+I` opens dev tools.
- Requires Node.js 20.19+ for the Vite build.

## Windows installer (setup .exe)

Build the installer with:

```bat
npm run build:setup
```

The setup file is written to
**`installer-output\LAN-DROP-Setup-1.0.0.exe`** (about 142 MB). It includes a
portable Node.js runtime, so the PC you install it on does **not** need Node.js
or this source folder.

Running the setup:

- **Not installed yet:** it simply installs LAN//DROP.
- **Already installed:** a dialog asks **Yes = Update**, **No = Remove**, or
  **Cancel = Exit setup**. Updating keeps your device name, theme, and shared
  files. Removing runs the uninstaller and exits.
- Silent install for IT use: `LAN-DROP-Setup-1.0.0.exe /S`
- Silent uninstall: `Uninstall LAN DROP.exe /S /currentuser`

### Right-click "Send with LAN//DROP"

The installer adds a Windows Explorer context menu entry for files and folders
with the LAN//DROP icon:

- Right-click a file → **Send with LAN//DROP**
- Right-click a folder → **Send folder with LAN//DROP** (sends every file inside)

The file is uploaded to the shared space immediately; if the app is closed it
opens automatically. The context menu uses this app's icon (**`icon.ico`**).
Regenerate the icon with `npm run build:icon`.

## Server-only portable exe (no setup)

If you only want a window that starts/stops the server and shows the WiFi
address, use:

**`server-app-output\LAN-DROP-Server.exe`**

It is a **single portable exe** — no installer, no Node.js needed. Double-click
it, press **START SERVER**, then copy the `http://192.168.x.x:3000` address to
your phone. Press **STOP SERVER** when finished. Rebuild it with:

```bat
npm run build:server-exe
```

Run the source version without packaging with `npm run server:app`.

## Download website

`website/index.html` is a static download page with the same brutalist green
theme. It lists Windows (setup + portable server exe), Android (both APKs), and
COMING SOON cards for Linux, iOS, and MacBook. It also links to the GitHub repo
(`site.js` → `GITHUB_URL`) and the Instagram profile
(`https://www.instagram.com/nvneyt/`).

Open it directly, or serve the folder:

```bat
cd website
npx serve .
```

The downloadable files are copied into `website/downloads/` (gitignored — they
are too large for Git). For real hosting, put them in GitHub Releases or another
file host and change the `href` values in `index.html`.

## Linux (Ubuntu / Debian, amd64)

Install from the signed APT repository hosted on GitHub Pages:

```bash
curl -fsSL https://zenvalt.github.io/lan-drop/setup.sh | sudo bash
sudo apt install lan-drop
```

The package installs two commands: `lan-drop` (full desktop app) and
`lan-drop-server` (small server/address window). The `.deb` is hosted in the
[GitHub Release](https://github.com/Zenvalt/lan-drop/releases/tag/v1.0.0);
the Pages site only hosts the signed repository metadata.

Rebuild it with `npm run build:linux`, `npm run build:deb`, then
`npm run publish:apt` and `npm run publish:pages`.

## Android APKs

Build both phone apps with:

```bat
npm run build:apks
```

Outputs:

The two apps have different Android package names (`com.landrop.mobile` and
`com.landrop.server`), so both install side by side on the same phone.

- **`apk-output\LAN-DROP.apk`** — the file-sharing app. It opens
  `http://192.168.1.3:3000/mobile.html`; edit `capacitor.config.json` if your
  PC's LAN IP changes, then rebuild.
- **`apk-output\LAN-DROP-Server.apk`** — a small status app. It checks whether
  the PC server is running, shows/copies the server address, and opens
  LAN//DROP. A phone cannot start the PC server itself, so start it with the
  desktop app first; set the address in the app if it differs from
  `http://192.168.1.3:3000`.

Building requires JDK 17 and Android SDK platform 34 with build-tools 34.
The build script finds them automatically and restores the main Capacitor
config after building both apps.

## Share with another device

1. Keep both devices on the same WiFi.
2. Scan the QR code on the host, or open the address shown under **ADDRESS** in
   the other device's browser. No code or pairing needed.
3. Drag files into the drop zone, or tap it to browse. They appear on every
   device immediately.
4. The **PC desktop island** (below) is only a desktop shortcut for dragging
   files and seeing who's online. It sends to everyone too.

## PC desktop island (always on top)

Double-click **`start-electron-island.bat`**. It starts the server if needed and
launches a transparent, borderless, always-on-top Electron window at the top
center of your Windows desktop. It renders the exact same liquid-glass
`island.html` used by other devices, so the UI matches everywhere. Hover expands
it and moving the pointer away shrinks it to the capsule.

`start-island.bat` (WebView2) and `start-island.bat` legacy scripts remain as
fallbacks.

To auto-start the island at Windows login, run **`add-startup.bat`** once. It
adds a silent Startup shortcut that launches the server and the Electron island.

- Hover the black/white liquid-glass capsule: it grows into a device list with
  phone / laptop icons and ONLINE / OFFLINE status.
- Drop a file onto a specific device row to send it only to that device. That
  device's island pops open and asks ACCEPT or DECLINE. On accept, the file is
  added to the shared space for everyone.
- Drop a file on the island background, or press `SEND`, to share with everyone
  immediately.
- `+` opens the add-device panel with the join link and a field to rename this
  PC.
- `X` closes the island.

### Android APK

A ready-to-install APK is at `C:\Users\amzgo\Downloads\LAN-DROP-mobile.apk`.
It points to `http://192.168.1.3:3000/mobile.html`. The big `+` button opens a
native ZXing QR scanner. If your PC's LAN IP changes, edit
`capacitor.config.json` and rebuild with `build-apk.bat`.

### Mobile app (PWA)

Open `http://192.168.1.3:3000/mobile.html` on your phone and use **Add to Home
Screen** from the browser menu to install it like an app. The big `+` button
opens the camera scanner.

When you tap the plus tile on the PC island, the PC creates a one-time pairing
token and shows a QR that encodes `mobile.html?pair=TOKEN`. Only a mobile browser
can claim that token — a desktop scan gets `OPEN THIS QR ON A PHONE`. Once the
phone claims it, the PC island shows `DEVICE ADDED` and the phone appears in the
shared device list.

### Other devices (macOS / Linux / phone)

Run `./setup-island.sh` (or `bash setup-island.sh`) on the other device while on
the same WiFi. Pass the server address if needed:

```bash
./setup-island.sh http://192.168.1.3:3000
```

It detects the system (MACBOOK / LINUX / PC), gives the device a stable identity,
and opens `/island.html` as a small app window. That page has the same capsule,
device icons, drag-to-device sending, and ACCEPT / DECLINE UI.

The island remembers its device identity in `%APPDATA%\lan-drop`.

If the phone can't connect, allow Node.js through **Windows Defender Firewall
for Private networks** (the prompt can appear the first time the server starts).
Also make sure your WiFi network is set to "Private" on Windows. Guest WiFi with
client isolation may block device-to-device traffic.

## How it works

- Zero npm dependencies: a Node HTTP server + Server-Sent Events.
- Files are streamed to disk, up to **2 GB per file**.
- No room codes or pairing; one shared space for the whole LAN.
- Device names are stored per device so you can see who's online.
- Files auto-delete after **12 hours**, can be purged from the UI, and are
  cleared when the server restarts.
- A room expires after being empty for 2 hours.
- The theme follows your system by default; the toggle is remembered.

Use it only on a network you trust. Don't expose the port to the internet.

## Custom port

```powershell
$env:PORT=3001; node server.js
```

```bat
set PORT=3001 && node server.js
```

## Files

```
server.js            HTTP server, rooms, uploads, SSE
react-app/           React + Electron desktop app (src, electron host, assets)
vite.config.mjs      Vite build config for the React app
start-react-app.bat  one-click desktop app launcher
scripts/             icon + Windows installer build scripts
installer/           NSIS install/update/remove + Explorer menu rules
installer-output/    built setup .exe (gitignored)
server-app/          React + Electron server-controller window
server-app-output/   built portable server exe (gitignored)
server-mobile/       React web UI inside the Server APK
capacitor.server.json  Capacitor config for the Server APK
apk-output/          built Android APKs (gitignored)
public/index.html    page
public/styles.css    brutalist green theme
public/app.js        pairing, QR, uploads, UI
public/vendor/       qrcode-generator (MIT)
public/fonts/        Space Grotesk + Space Mono (SIL OFL)
uploads/             temporary shared files
start.bat            Windows server launcher
start-island.bat     Windows island launcher
launch-island.ps1    opens the island Chrome app window
pin-island.ps1       keeps that window always-on-top at screen top
pc-island.ps1        legacy WinForms overlay (fallback)
setup-island.sh      macOS/Linux island setup
public/island.html   liquid-glass island page used everywhere
```

Fonts are licensed under the SIL Open Font License; license texts are in
`public/fonts/`. The QR generator is by Kazuhiko Arase and licensed under MIT
(see the header of `public/vendor/qrcode.js`).
