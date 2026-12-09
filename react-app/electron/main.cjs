'use strict';

/**
 * LAN//DROP Desktop — Electron host for the React front-end.
 *
 * The renderer never talks to port 3000 directly. All HTTP (including SSE and
 * uploads) happens here in the main process, which means no CORS workarounds,
 * native file dialogs, and real disk streaming for files up to 2 GB.
 */

const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(__dirname, '..', 'dist');
const CONFIG_FILE = path.join(app.getPath('userData'), 'desktop-device.json');

const DEFAULT_SERVER = process.env.LAN_DROP_SERVER || 'http://127.0.0.1:3000';

let win = null;
let sseRequest = null;
let sseRetryTimer = null;
let sseGeneration = 0;
let uploadQueue = [];
let uploadActive = false;
let sendFilesQueued = false;

/* -------------------------------------------------------------------------- */
/* Config                                                                     */
/* -------------------------------------------------------------------------- */

function cleanName(value) {
  return (
    String(value || '')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .toUpperCase()
      .slice(0, 16) || 'DESKTOP'
  );
}

function normalizeServerUrl(value) {
  let raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return DEFAULT_SERVER;

  if (!/^https?:\/\//i.test(raw)) {
    // Repair common typos such as "https//:host" and bare "host:port".
    raw = raw.replace(/^https?\/*:?:?\/*/i, '').replace(/^\/+/, '');
    raw = `http://${raw}`;
  }

  try {
    const url = new URL(raw);
    if (!url.hostname || !/^https?:$/.test(url.protocol)) return DEFAULT_SERVER;
    return raw;
  } catch {
    return DEFAULT_SERVER;
  }
}

function loadConfig() {
  const fallback = {
    id: crypto.randomUUID(),
    name: 'DESKTOP',
    type: 'DESKTOP',
    serverUrl: DEFAULT_SERVER,
  };
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return {
      id: /^[A-Za-z0-9_-]{4,64}$/.test(saved.id || '') ? saved.id : fallback.id,
      name: cleanName(saved.name || fallback.name),
      type: 'DESKTOP',
      serverUrl: normalizeServerUrl(saved.serverUrl || DEFAULT_SERVER),
    };
  } catch {
    return fallback;
  }
}

let config = loadConfig();
saveConfig();

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`);
  } catch (error) {
    console.error('Could not save desktop config:', error);
  }
}

function baseUrl() {
  return config.serverUrl || DEFAULT_SERVER;
}

function isLocalServer() {
  try {
    const host = new URL(baseUrl()).hostname.replace(/^\[|\]$/g, '');
    if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(host)) return true;
    for (const addresses of Object.values(os.networkInterfaces())) {
      for (const address of addresses || []) {
        if (address.address === host) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function sendStatus(status) {
  send('server:status', status);
}

function mimeFromName(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  const map = {
    txt: 'text/plain', html: 'text/html', css: 'text/css', js: 'text/javascript',
    json: 'application/json', pdf: 'application/pdf', png: 'image/png',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    svg: 'image/svg+xml', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4',
    webm: 'video/webm', zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

function buildUrl(pathname, query = {}) {
  const url = new URL(pathname, baseUrl());
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url;
}

function transport(url) {
  return url.protocol === 'https:' ? https : http;
}

function requestRaw({ method = 'GET', path: pathname = '/', query = {}, headers = {}, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = buildUrl(pathname, query);
    const req = transport(url).request(
      url,
      { method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
          const status = res.statusCode || 0;
          resolve({ status, ok: status >= 200 && status < 300, data, text });
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('Request timed out.')));
    req.end();
  });
}

/* -------------------------------------------------------------------------- */
/* Start the shared server if it is not up yet                                */
/* -------------------------------------------------------------------------- */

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
    // Fall back to PATH lookup below.
  }
  return 'node';
}

function spawnServer() {
  try {
    const child = spawn(findNode(), [path.join(PROJECT_ROOT, 'server.js')], {
      cwd: PROJECT_ROOT,
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        LAN_DROP_UPLOAD_DIR: path.join(app.getPath('userData'), 'uploads'),
      },
    });
    child.on('error', (error) => console.error('Could not start server:', error));
    child.unref();
  } catch (error) {
    console.error('Could not start server:', error);
  }
}

async function ensureServer() {
  try {
    await requestRaw({ path: '/api/info', timeout: 2500 });
    return true;
  } catch {
    // Fall through.
  }
  if (!isLocalServer()) return false;

  spawnServer();
  for (let attempt = 0; attempt < 16; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      await requestRaw({ path: '/api/info', timeout: 1500 });
      return true;
    } catch {
      // Keep waiting.
    }
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Server-Sent Events                                                         */
/* -------------------------------------------------------------------------- */

function scheduleReconnect(generation) {
  if (generation !== sseGeneration) return;
  clearTimeout(sseRetryTimer);
  sseRetryTimer = setTimeout(connectEvents, 2000);
  sseRetryTimer.unref?.();
}

function connectEvents() {
  if (!win || win.isDestroyed()) return;

  const generation = ++sseGeneration;
  if (sseRequest) {
    try {
      sseRequest.destroy();
    } catch {
      // Already gone.
    }
    sseRequest = null;
  }

  sendStatus('connecting');
  const url = buildUrl('/api/events', {
    client: config.id,
    label: config.name,
    type: config.type,
  });

  let request;
  try {
    request = transport(url).get(
      url,
      { headers: { 'x-client-id': config.id } },
      (res) => {
        if (generation !== sseGeneration) {
          res.resume();
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          sendStatus('offline');
          scheduleReconnect(generation);
          return;
        }

        sendStatus('live');
        let buffer = '';

        res.on('data', (chunk) => {
          if (generation !== sseGeneration) return;
          buffer += chunk.toString('utf8');
          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);

            let type = 'message';
            const dataLines = [];
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('event:')) type = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) {
              let data = null;
              try {
                data = JSON.parse(dataLines.join('\n'));
              } catch {
                data = null;
              }
              send('server:event', { type, data });
            }
            boundary = buffer.indexOf('\n\n');
          }
        });

        res.on('close', () => {
          if (generation !== sseGeneration) return;
          sendStatus('offline');
          scheduleReconnect(generation);
        });
        res.on('error', () => {
          if (generation !== sseGeneration) return;
          sendStatus('offline');
          scheduleReconnect(generation);
        });
      },
    );
  } catch {
    sendStatus('offline');
    scheduleReconnect(generation);
    return;
  }

  request.on('error', () => {
    if (generation !== sseGeneration) return;
    sendStatus('offline');
    scheduleReconnect(generation);
  });
  sseRequest = request;
}

/* -------------------------------------------------------------------------- */
/* Uploads                                                                    */
/* -------------------------------------------------------------------------- */

function sendUploadError(id, message) {
  send('upload:error', { id, error: message || 'Upload failed.' });
}

function performUpload(job) {
  return new Promise((resolve, reject) => {
    const url = buildUrl('/api/upload', {
      name: job.name,
      type: job.type || mimeFromName(job.name),
    });

    const req = transport(url).request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': job.type || mimeFromName(job.name),
          'Content-Length': job.size,
          'x-client-id': job.clientId || config.id,
          'x-client-label': job.label || config.name,
          'x-upload-id': job.id,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let payload = null;
          try {
            payload = JSON.parse(text);
          } catch {
            payload = null;
          }
          resolve({ status: res.statusCode || 0, payload });
        });
      },
    );

    req.on('error', reject);
    req.setTimeout(0);

    let sent = 0;
    const stream = fs.createReadStream(job.filePath);
    stream.on('data', (chunk) => {
      sent += chunk.length;
      send('upload:progress', { id: job.id, loaded: sent, total: job.size });
    });
    stream.on('error', (error) => {
      req.destroy(error);
      reject(error);
    });
    stream.pipe(req);
  });
}

async function pumpUploads() {
  if (uploadActive) return;
  const job = uploadQueue.shift();
  if (!job) return;
  uploadActive = true;

  try {
    const stat = await fsp.stat(job.filePath);
    job.size = stat.size;
    const result = await performUpload(job);
    if (result.status === 201 && result.payload && result.payload.file) {
      send('upload:done', { id: job.id, file: result.payload.file });
    } else {
      sendUploadError(
        job.id,
        (result.payload && result.payload.error) || `Upload failed (${result.status}).`,
      );
    }
  } catch (error) {
    sendUploadError(job.id, error && error.message);
  } finally {
    uploadActive = false;
    pumpUploads();
  }
}

/* -------------------------------------------------------------------------- */
/* Native dialogs                                                             */
/* -------------------------------------------------------------------------- */

async function listFilesIn(directory, output) {
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await listFilesIn(fullPath, output);
    else if (entry.isFile()) output.push(fullPath);
  }
}

/* The Explorer context menu launches the app with: LAN DROP.exe --send "path" */
function collectSendTargets(argv) {
  const index = Array.prototype.indexOf.call(argv || [], '--send');
  if (index === -1) return [];
  return (argv || [])
    .slice(index + 1)
    .filter((argument) => argument && !argument.startsWith('--'));
}

async function queueSendFiles(argv) {
  const targets = collectSendTargets(argv);
  if (targets.length === 0) return;

  const filePaths = [];
  for (const target of targets) {
    try {
      const stat = await fsp.stat(target);
      if (stat.isDirectory()) await listFilesIn(target, filePaths);
      else if (stat.isFile()) filePaths.push(target);
    } catch {
      // The file may have moved or been deleted.
    }
  }

  for (const filePath of filePaths) {
    uploadQueue.push({
      id: crypto.randomUUID(),
      filePath,
      name: path.basename(filePath),
      type: mimeFromName(filePath),
      clientId: config.id,
      label: config.name,
    });
  }
  if (uploadQueue.length > 0) pumpUploads();
}

async function openPicker(kind) {
  if (!win) return [];
  const properties =
    kind === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'];
  const result = await dialog.showOpenDialog(win, {
    title: kind === 'folder' ? 'Choose a folder to share' : 'Choose files to share',
    properties,
  });
  if (result.canceled || result.filePaths.length === 0) return [];

  if (kind !== 'folder') return result.filePaths;

  const paths = [];
  for (const directory of result.filePaths) {
    await listFilesIn(directory, paths);
  }
  return paths;
}

function downloadToFile(fileId, target) {
  return new Promise((resolve, reject) => {
    const url = buildUrl(`/api/files/${encodeURIComponent(fileId)}`);
    const req = transport(url).get(
      url,
      { headers: { 'x-client-id': config.id } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Download failed (${res.statusCode}).`));
          return;
        }
        const output = fs.createWriteStream(target);
        res.pipe(output);
        output.on('finish', () => output.close(() => resolve()));
        output.on('error', (error) => {
          res.destroy();
          reject(error);
        });
      },
    );
    req.on('error', reject);
  });
}

async function saveFileDialog(fileId, name) {
  if (!win) return { canceled: true };
  const result = await dialog.showSaveDialog(win, {
    title: 'Save file',
    defaultPath: String(name || 'download').replace(/[\\/:*?"<>|]/g, '-'),
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await downloadToFile(fileId, result.filePath);
  return { canceled: false, filePath: result.filePath };
}

/* -------------------------------------------------------------------------- */
/* IPC                                                                        */
/* -------------------------------------------------------------------------- */

ipcMain.on('desktop:ready', () => {
  connectEvents();
  if (!sendFilesQueued) {
    sendFilesQueued = true;
    queueSendFiles(process.argv);
  }
});

ipcMain.handle('desktop:config', () => ({ ...config }));
ipcMain.handle('desktop:config:set', (_event, patch) => {
  if (!patch || typeof patch !== 'object') return { ...config };
  if (typeof patch.name === 'string') config.name = cleanName(patch.name);
  if (typeof patch.serverUrl === 'string' && patch.serverUrl.trim()) {
    config.serverUrl = normalizeServerUrl(patch.serverUrl);
  }
  saveConfig();
  connectEvents();
  return { ...config };
});

ipcMain.handle('server:request', (_event, options) => requestRaw(options || {}));
ipcMain.handle('dialog:open', (_event, kind) => openPicker(kind));
ipcMain.handle('dialog:save', (_event, fileId, name) => saveFileDialog(fileId, name));

ipcMain.handle('upload:file', (_event, filePath, meta) => {
  if (!filePath || typeof filePath !== 'string') {
    sendUploadError(meta?.id, 'No file path was provided.');
    return { ok: false };
  }
  uploadQueue.push({
    id: meta?.id || crypto.randomUUID(),
    filePath,
    name: meta?.name || path.basename(filePath),
    type: meta?.type || mimeFromName(filePath),
    clientId: meta?.clientId || config.id,
    label: meta?.label || config.name,
  });
  pumpUploads();
  return { ok: true };
});

/* -------------------------------------------------------------------------- */
/* App lifecycle                                                              */
/* -------------------------------------------------------------------------- */

async function createWindow() {
  await ensureServer();

  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 820,
    minHeight: 600,
    title: 'LAN//DROP Desktop',
    backgroundColor: '#e7ffdc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);

  // Keep a browser-like reload even with the native menu hidden.
  win.webContents.on('before-input-event', (_event, input) => {
    const key = input.key.toLowerCase();
    if (input.type !== 'keyDown') return;
    if ((input.control && key === 'r') || key === 'f5') {
      win.reload();
    }
    if (input.control && input.shift && key === 'i') {
      win.webContents.toggleDevTools();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    win = null;
  });

  // The renderer opens the event stream once its listeners are attached.
  await win.loadFile(path.join(DIST_DIR, 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    queueSendFiles(argv);
  });

  app.whenReady().then(createWindow);

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('before-quit', () => {
    sseGeneration += 1;
    clearTimeout(sseRetryTimer);
    if (sseRequest) {
      try {
        sseRequest.destroy();
      } catch {
        // Ignore.
      }
    }
    // The shared Node server is intentionally left running so phones and
    // other devices can keep sharing after this window closes.
  });
}
