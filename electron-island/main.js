'use strict';

const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SMALL = { width: 150, height: 38 };
const BIG = { width: 380, height: 330 };

function getIdentity() {
  const store = path.join(os.homedir(), 'AppData', 'Roaming', 'lan-drop');
  const file = path.join(store, 'island-device.json');
  try {
    fs.mkdirSync(store, { recursive: true });
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved && saved.id) {
      return { id: saved.id, name: saved.name || 'PC' };
    }
  } catch {}

  const fresh = { id: require('crypto').randomUUID(), name: 'PC' };
  try {
    fs.writeFileSync(file, JSON.stringify(fresh, null, 2));
  } catch {}
  return fresh;
}

async function getBase() {
  try {
    const response = await fetch('http://localhost:3000/api/info');
    const info = await response.json();
    if (info.urls && info.urls[0]) return info.urls[0].url;
  } catch {}
  return 'http://localhost:3000';
}

function centerWindow(win, size) {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const x = Math.round(area.x + (area.width - size.width) / 2);
  const y = area.y + 6;
  win.setBounds({ x, y, width: size.width, height: size.height }, false);
}

async function createIsland() {
  const identity = getIdentity();
  const base = await getBase();

  const url =
    `${base}/island.html?id=${encodeURIComponent(identity.id)}` +
    `&name=${encodeURIComponent(identity.name)}` +
    `&type=PC&server=${encodeURIComponent(base)}`;

  const win = new BrowserWindow({
    width: SMALL.width,
    height: SMALL.height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setBackgroundColor('#00000000');
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const logFile = path.join(os.homedir(), 'AppData', 'Roaming', 'lan-drop', 'electron-messages.log');
  const log = (text) => {
    try { fs.appendFileSync(logFile, `${new Date().toISOString()}  ${text}\n`); } catch {}
  };

  let offerOpen = false;
  let currentSize = SMALL;
  let animTimer = null;

  const animateSize = (target) => {
    if (target.width === currentSize.width && target.height === currentSize.height && !animTimer) return;
    currentSize = target;
    if (animTimer) clearInterval(animTimer);

    const start = win.getBounds();
    const steps = 22;
    let step = 0;

    animTimer = setInterval(() => {
      step += 1;
      const t = Math.min(1, step / steps);
      const eased = 1 - Math.pow(1 - t, 3);
      const width = Math.round(start.width + (target.width - start.width) * eased);
      const height = Math.round(start.height + (target.height - start.height) * eased);
      centerWindow(win, { width, height });

      if (step >= steps) {
        clearInterval(animTimer);
        animTimer = null;
        centerWindow(win, target);
      }
    }, 16);

    log(`SIZE=${target.width}x${target.height}`);
  };

  let closeTimer = null;
  let lastOpenAt = 0;

  const cursorInside = () => {
    const point = screen.getCursorScreenPoint();
    const b = win.getBounds();
    return (
      point.x >= b.x - 6 && point.x <= b.x + b.width + 6 &&
      point.y >= b.y - 6 && point.y <= b.y + b.height + 6
    );
  };

  ipcMain.removeAllListeners('island-resize');
  ipcMain.on('island-resize', (_event, mode) => {
    log(`MODE=${mode}`);

    if (mode === 'open' || mode === 'hover-open') {
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = null;
      lastOpenAt = Date.now();
      offerOpen = mode === 'open';
      animateSize(BIG);
      return;
    }

    if (mode === 'close') {
      offerOpen = false;
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (!cursorInside()) animateSize(SMALL);
      }, 300);
      return;
    }

    if (mode === 'hover-close') {
      // Ignore the mouseleave fired while the window is still growing.
      if (Date.now() - lastOpenAt < 1400) return;

      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (offerOpen || cursorInside()) return;
        animateSize(SMALL);
      }, 500);
    }
  });

  win.once('ready-to-show', () => {
    centerWindow(win, SMALL);
    win.show();
  });

  win.on('closed', () => {
    win.destroy();
  });

  await win.loadURL(url);
  return win;
}

app.whenReady().then(createIsland);

app.on('window-all-closed', () => app.quit());
