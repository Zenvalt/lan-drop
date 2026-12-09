'use strict';

/**
 * LAN//DROP Server — tiny Electron window that starts/stops the Node server
 * and shows the addresses other devices can open. Packaged as a portable exe.
 */

const { app, BrowserWindow, clipboard, ipcMain, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PORT = Number.parseInt(process.env.PORT || '3000', 10);
let serverProcess = null;
let win = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findNode() {
  if (process.env.LAN_DROP_NODE && fs.existsSync(process.env.LAN_DROP_NODE)) {
    return process.env.LAN_DROP_NODE;
  }
  const candidates = [
    path.join(
      process.resourcesPath || '',
      process.platform === 'win32' ? 'node.exe' : 'node',
    ),
    path.join(process.env.ProgramFiles || '', 'nodejs', 'node.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'nodejs', 'node.exe'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  try {
    const found = execFileSync(
      process.platform === 'win32' ? 'where.exe' : 'which',
      ['node'],
      { encoding: 'utf8' },
    )
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (found && fs.existsSync(found)) return found;
  } catch {
    // Fall back to PATH.
  }
  return 'node';
}

function serverScript() {
  const local = path.join(PROJECT_ROOT, 'server.js');
  if (fs.existsSync(local)) return local;
  return path.resolve(PROJECT_ROOT, '..', 'server.js');
}

function lanAddresses() {
  const found = [];
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      if (!found.includes(address.address)) found.push(address.address);
    }
  }
  const rank = (address) => {
    if (address.startsWith('192.168.')) return 0;
    if (address.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
    if (address.startsWith('169.254.')) return 4;
    return 3;
  };
  found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return found.map((address) => ({ address }));
}

function isRunning() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port: PORT, path: '/api/info', timeout: 1200 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function getStatus() {
  const running = await isRunning();
  return {
    running,
    owned: Boolean(serverProcess && serverProcess.exitCode === null),
    starting: false,
    port: PORT,
    addresses: lanAddresses(),
  };
}

async function startServer() {
  if (await isRunning()) {
    return { message: 'Server is already running on this computer.' };
  }

  const logs = [];
  const child = spawn(findNode(), [serverScript()], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      LAN_DROP_UPLOAD_DIR: path.join(app.getPath('userData'), 'uploads'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess = child;
  child.stdout.on('data', (chunk) => logs.push(chunk.toString('utf8')));
  child.stderr.on('data', (chunk) => logs.push(chunk.toString('utf8')));
  child.on('exit', () => {
    if (serverProcess === child) serverProcess = null;
  });
  child.on('error', (error) => logs.push(error.message));

  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(400);
    if (await isRunning()) return { message: 'Server started. Share the address below.' };
    if (child.exitCode !== null) break;
  }
  return {
    message: `Could not start the server. ${logs.join('').trim().slice(-240)}`,
  };
}

async function stopServer() {
  const child = serverProcess;
  if (!child || child.exitCode !== null) {
    if (await isRunning()) {
      return { message: 'The server was started by another app. Close it there.' };
    }
    return { message: 'The server is not running.' };
  }

  child.kill();
  await Promise.race([once(child, 'exit').catch(() => {}), sleep(3000)]);
  serverProcess = null;
  return { message: 'Server stopped. Shared files have been cleared.' };
}

ipcMain.handle('server:status', getStatus);
ipcMain.handle('server:start', startServer);
ipcMain.handle('server:stop', stopServer);
ipcMain.handle('clipboard:copy', (_event, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

async function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 720,
    height: 700,
    minWidth: 600,
    minHeight: 560,
    title: 'LAN//DROP Server',
    backgroundColor: '#e7ffdc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.on('closed', () => {
    win = null;
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  if (serverProcess && serverProcess.exitCode === null) serverProcess.kill();
});
