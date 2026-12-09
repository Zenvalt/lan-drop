'use strict';

/**
 * LAN//DROP
 * Zero-dependency local file sharing.
 *
 * Files are streamed to ./uploads, announced to every device in a room via
 * Server-Sent Events, and automatically deleted after a fixed TTL.
 */

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = process.env.LAN_DROP_UPLOAD_DIR || path.join(__dirname, 'uploads');

const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const FILE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const ROOM_EMPTY_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours after the last device leaves
const PUBLIC_ROOM_CODE = 'PUBLIC';

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('Invalid PORT. Use a number between 1 and 65535.');
  process.exit(1);
}

/** @type {Map<string, Room>} */
const rooms = new Map();
/** @type {Map<string, SharedFile>} */
const filesById = new Map();
/** @type {Map<string, Offer>} */
const offersById = new Map();
/** @type {Map<string, PairingRequest>} */
const pairsByToken = new Map();

const publicRoom = createRoom();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, status, text) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function sendEvent(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // A dead connection is cleaned up by its close handler.
  }
}

function broadcast(room, event, data) {
  for (const client of room.clients.values()) {
    sendEvent(client.res, event, data);
  }
}

function sendToClient(room, clientId, event, data) {
  const client = room.clients.get(clientId);
  if (client) sendEvent(client.res, event, data);
}

function sanitizeCode(value) {
  const code = String(value || '').toUpperCase();
  return /^[A-Z0-9]{4}$/.test(code) ? code : null;
}

function sanitizeLabel(value) {
  return (
    String(value || '')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .toUpperCase()
      .slice(0, 16) || 'DEVICE'
  );
}

function sanitizeClientId(value) {
  const id = String(value || '');
  return /^[A-Za-z0-9_-]{4,64}$/.test(id) ? id : crypto.randomBytes(8).toString('hex');
}

function sanitizeUploadId(value) {
  const id = String(value || '');
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

function safeFileName(rawName) {
  let name = String(rawName || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .trim();

  if (!name) name = 'file';

  if (name.length > 180) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
    name = name.slice(0, 180 - ext.length) + ext;
  }

  return name;
}

function encodeRFC5987(value) {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function contentDisposition(name) {
  const fallback =
    name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download';
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeRFC5987(name)}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = -1;
  do {
    value /= 1024;
    index += 1;
  } while (value >= 1024 && index < units.length - 1);
  const shown = value >= 100 ? Math.round(value) : Number(value.toFixed(1));
  return `${shown} ${units[index]}`;
}

function publicFile(file) {
  return {
    id: file.id,
    name: file.name,
    size: file.size,
    mime: file.mime,
    at: file.at,
    ownerId: file.ownerId,
    ownerLabel: file.ownerLabel,
    uploadId: file.uploadId,
  };
}

function peerList(room) {
  return [...room.clients.values()].map((client) => ({
    id: client.id,
    label: client.label,
    type: client.type,
  }));
}

const DEVICE_ONLINE_MS = 12 * 1000;

function touchDevice(room, id, label, type) {
  const cleanId = sanitizeClientId(id);
  const existing = room.knownDevices.get(cleanId) || {};
  const device = {
    id: cleanId,
    label: sanitizeLabel(label || existing.label || 'DEVICE'),
    type: sanitizeLabel(type || existing.type || 'DEVICE'),
    lastSeen: Date.now(),
  };
  room.knownDevices.set(cleanId, device);
  return device;
}

function deviceList(room) {
  const now = Date.now();
  return [...room.knownDevices.values()]
    .map((device) => ({
      id: device.id,
      label: device.label,
      type: device.type,
      online:
        room.clients.has(device.id) || now - device.lastSeen < DEVICE_ONLINE_MS,
      lastSeen: device.lastSeen,
    }))
    .sort(
      (a, b) =>
        Number(b.online) - Number(a.online) || a.label.localeCompare(b.label),
    );
}

function broadcastDevices(room) {
  broadcast(room, 'devices', { devices: deviceList(room) });
}

function canSeeFile() {
  // One shared LAN space: every file is visible to every device.
  return true;
}

function broadcastFileEvent(room, event, payload) {
  broadcast(room, event, payload);
}

function lanUrls() {
  const result = [];
  for (const [interfaceName, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      result.push({
        address: address.address,
        interface: interfaceName,
        url: `http://${address.address}:${PORT}`,
      });
    }
  }

  const rank = (address) => {
    if (address.startsWith('192.168.')) return 0;
    if (address.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
    if (address.startsWith('169.254.')) return 4;
    return 3;
  };

  result.sort(
    (a, b) => rank(a.address) - rank(b.address) || a.address.localeCompare(b.address),
  );
  return result;
}

// ---------------------------------------------------------------------------
// Room and file lifecycle
// ---------------------------------------------------------------------------

function createRoom() {
  const room = {
    code: PUBLIC_ROOM_CODE,
    createdAt: Date.now(),
    clients: new Map(),
    knownDevices: new Map(),
    files: new Map(),
    cleanupTimer: null,
  };
  rooms.set(room.code, room);
  return room;
}

function scheduleRoomCleanup(room) {
  if (room.code === PUBLIC_ROOM_CODE) return;
  clearTimeout(room.cleanupTimer);
  room.cleanupTimer = null;
  if (room.clients.size > 0) return;

  room.cleanupTimer = setTimeout(() => {
    if (room.clients.size === 0) destroyRoom(room);
  }, ROOM_EMPTY_TTL_MS);
  room.cleanupTimer.unref?.();
}

function destroyRoom(room) {
  clearTimeout(room.cleanupTimer);
  room.cleanupTimer = null;
  if (room.code === PUBLIC_ROOM_CODE) return;

  for (const file of room.files.values()) {
    filesById.delete(file.id);
    fsp.unlink(file.path).catch(() => {});
  }
  room.files.clear();
  rooms.delete(room.code);

  for (const client of room.clients.values()) {
    try {
      client.res.end();
    } catch {
      // Already gone.
    }
  }
  room.clients.clear();
}

function removeFile(file) {
  filesById.delete(file.id);
  const room = rooms.get(file.roomCode);
  if (room) {
    room.files.delete(file.id);
    broadcastFileEvent(room, 'file:remove', { id: file.id });
  }
  fsp.unlink(file.path).catch(() => {});
}

// Expire old files and unanswered offers once a minute.
const expiryTimer = setInterval(() => {
  const now = Date.now();
  for (const file of [...filesById.values()]) {
    if (now - file.at >= FILE_TTL_MS) removeFile(file);
  }
  for (const offer of [...offersById.values()]) {
    if (now - offer.at >= 5 * 60 * 1000) {
      offersById.delete(offer.id);
      fsp.unlink(offer.path).catch(() => {});
      sendToClient(publicRoom, offer.from, 'offer:declined', { id: offer.id });
      sendToClient(publicRoom, offer.to, 'offer:resolved', { id: offer.id });
    }
  }
  for (const [token, pair] of pairsByToken) {
    if (now - pair.createdAt > 5 * 60 * 1000) pairsByToken.delete(token);
  }
}, 60 * 1000);
expiryTimer.unref?.();

// ---------------------------------------------------------------------------
// HTTP handlers
// ---------------------------------------------------------------------------

function handleEvents(req, res, url, room) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  });
  res.write('retry: 2000\n\n');

  const clientId = sanitizeClientId(
    req.headers['x-client-id'] || url.searchParams.get('client'),
  );
  const label = sanitizeLabel(url.searchParams.get('label'));
  const type = sanitizeLabel(url.searchParams.get('type') || 'DEVICE');

  const previous = room.clients.get(clientId);
  if (previous && previous.res !== res) {
    try {
      previous.res.end();
    } catch {
      // Already closed.
    }
    room.clients.delete(clientId);
  }

  const client = { id: clientId, label, type, res, joinedAt: Date.now() };
  room.clients.set(clientId, client);
  touchDevice(room, clientId, label, type);
  clearTimeout(room.cleanupTimer);
  room.cleanupTimer = null;

  sendEvent(res, 'init', {
    room: room.code,
    peers: peerList(room),
    devices: deviceList(room),
    files: [...room.files.values()]
      .filter((file) => canSeeFile(file, clientId))
      .sort((a, b) => b.at - a.at)
      .map(publicFile),
    limits: {
      maxFileBytes: MAX_FILE_BYTES,
      fileTtlMs: FILE_TTL_MS,
    },
  });
  broadcast(room, 'peers', { peers: peerList(room) });
  broadcastDevices(room);

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      // Close handler will notice.
    }
  }, 20 * 1000);
  keepAlive.unref?.();

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepAlive);

    if (room.clients.get(clientId)?.res === res) {
      room.clients.delete(clientId);
      const known = room.knownDevices.get(clientId);
      if (known) known.lastSeen = 0;
      broadcast(room, 'peers', { peers: peerList(room) });
      broadcastDevices(room);
      if (room.clients.size === 0) scheduleRoomCleanup(room);
    }
  };

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}

async function handleUpload(req, res, url, room) {
  const rawName = url.searchParams.get('name');
  if (!rawName) {
    sendJson(res, 400, { error: 'Missing file name.' });
    return;
  }

  const lengthHeader = req.headers['content-length'];
  if (lengthHeader === undefined) {
    sendJson(res, 411, { error: 'Content-Length is required.' });
    return;
  }

  const declaredSize = Number(lengthHeader);
  if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
    sendJson(res, 400, { error: 'Invalid Content-Length.' });
    return;
  }

  if (declaredSize > MAX_FILE_BYTES) {
    sendJson(res, 413, {
      error: `File is too large. The limit is ${formatBytes(MAX_FILE_BYTES)}.`,
    });
    req.resume();
    return;
  }

  const name = safeFileName(rawName);
  const rawType = String(url.searchParams.get('type') || '').toLowerCase();
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(rawType)
    ? rawType
    : 'application/octet-stream';

  const ownerId = sanitizeClientId(
    req.headers['x-client-id'] || url.searchParams.get('client'),
  );
  const ownerLabel = sanitizeLabel(
    req.headers['x-client-label'] || room.clients.get(ownerId)?.label || 'DEVICE',
  );
  const uploadId = sanitizeUploadId(req.headers['x-upload-id']);

  const id = crypto.randomUUID();
  const filePath = path.join(UPLOAD_DIR, `${id}.bin`);

  let received = 0;
  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      received += chunk.length;
      if (received > MAX_FILE_BYTES) {
        callback(new Error('FILE_TOO_LARGE'));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(req, limiter, fs.createWriteStream(filePath, { flags: 'wx' }));
  } catch (error) {
    fsp.unlink(filePath).catch(() => {});
    if (res.writableEnded || res.destroyed) return;
    if (error && error.message === 'FILE_TOO_LARGE') {
      sendJson(res, 413, {
        error: `File is too large. The limit is ${formatBytes(MAX_FILE_BYTES)}.`,
      });
    } else {
      sendJson(res, 400, { error: 'Upload failed or was interrupted.' });
    }
    return;
  }

  if (received !== declaredSize) {
    fsp.unlink(filePath).catch(() => {});
    sendJson(res, 400, { error: 'Upload was incomplete. Try again.' });
    return;
  }

  if (!rooms.has(room.code)) {
    fsp.unlink(filePath).catch(() => {});
    sendJson(res, 410, { error: 'This room has expired.' });
    return;
  }

  const file = {
    id,
    name,
    size: received,
    mime,
    at: Date.now(),
    ownerId,
    ownerLabel,
    uploadId,
    roomCode: room.code,
    path: filePath,
  };

  room.files.set(id, file);
  filesById.set(id, file);
  broadcastFileEvent(room, 'file:add', publicFile(file));
  sendJson(res, 201, { ok: true, file: publicFile(file) });
}

/** Upload multiple files as a folder */
async function handleFolderUpload(req, res, url, room) {
  const folderName = url.searchParams.get('name') || 'untitled-folder';
  if (!folderName) {
    sendJson(res, 400, { error: 'Missing folder name.' });
    return;
  }

  const sanitizedFolderName = safeFileName(folderName);
  if (!sanitizedFolderName) {
    sendJson(res, 400, { error: 'Invalid folder name.' });
    return;
  }

  const folderDir = path.join(UPLOAD_DIR, `folder-${crypto.randomUUID()}`);
  try {
    await fsp.mkdir(folderDir, { recursive: true });
  } catch (error) {
    sendJson(res, 500, { error: 'Failed to create folder directory.' });
    return;
  }

  const contentLength = req.headers['content-length'];
  if (contentLength === undefined) {
    // No content-length: read all files from multipart/form-data
    // We'll handle this by collecting chunks
    await handleFolderUploadWithoutLength(req, res, folderDir);
    return;
  }

  const declaredSize = Number(contentLength);
  if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
    await fsp.rm(folderDir, { recursive: true, force: true });
    sendJson(res, 400, { error: 'Invalid Content-Length.' });
    return;
  }

  if (declaredSize > MAX_FILE_BYTES) {
    await fsp.rm(folderDir, { recursive: true, force: true });
    sendJson(res, 413, {
      error: `Total folder size exceeds limit of ${formatBytes(MAX_FILE_BYTES)}.`,
    });
    req.resume();
    return;
  }

  let received = 0;
  const fields = {};
  const files = [];

  // Parse multipart form data manually
  const boundary = `----WebKitFormBoundary${req.headers['content-type'].split('=')[1]}`;
  
  try {
    const body = await new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });

    // Simple multipart parsing - split by boundary
    const bodyString = body.toString('utf-8');
    const parts = bodyString.split(boundary).filter(part => part.trim());
    
    for (const part of parts) {
      if (part.includes('name="file"') || part.includes('name="files"')) {
        // Extract filename
        const filenameMatch = part.match(/filename="([^"]+)"/);
        const filename = filenameMatch ? filenameMatch[1] : 'upload.bin';
        const fileData = part.split('\r\n\r\n').pop();
        const safeFileName = safeFileName(filename) || `file-${files.length}`;
        files.push({
          name: safeFileName,
          data: Buffer.from(fileData || '', 'utf-8'),
        });
      } else if (part.includes('name="')) {
        // Extract form field
        const fieldMatch = part.match(/name="([^"]+)"/);
        if (fieldMatch) {
          const fieldName = fieldMatch[1];
          const valueMatch = part.split(`\r\n\r\n`).pop();
          const valueEnd = valueMatch?.indexOf('\r\n--');
          const value = valueEnd !== -1 ? valueMatch.substring(0, valueEnd) : valueMatch || '';
          fields[fieldName] = value;
        }
      }
    }
  } catch (error) {
    await fsp.rm(folderDir, { recursive: true, force: true });
    sendJson(res, 400, { error: 'Failed to parse folder upload.' });
    return;
  }

  // Save each file to the folder
  const uploadedFiles = [];
  for (const file of files) {
    const filePath = path.join(folderDir, file.name);
    try {
      await fsp.writeFile(filePath, file.data);
      uploadedFiles.push({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.data.length,
        mime: 'application/octet-stream',
        at: Date.now(),
        ownerId: sanitizeClientId(req.headers['x-client-id'] || url.searchParams.get('client')),
        ownerLabel: sanitizeLabel(req.headers['x-client-label'] || 'DEVICE'),
        uploadId: crypto.randomUUID().toString('hex').substring(0, 16),
        roomCode: room.code,
        path: filePath,
      });
      room.files.set(filePath, {
        id: crypto.randomUUID(),
        name: file.name,
        size: file.data.length,
        mime: 'application/octet-stream',
        at: Date.now(),
        ownerId: sanitizeClientId(req.headers['x-client-id'] || url.searchParams.get('client')),
        ownerLabel: sanitizeLabel(req.headers['x-client-label'] || 'DEVICE'),
        uploadId: crypto.randomUUID().toString('hex').substring(0, 16),
        roomCode: room.code,
        path: filePath,
      });
      filesById.set(`${filePath}-${crypto.randomUUID()}`, {
        id: crypto.randomUUID(),
        name: file.name,
        size: file.data.length,
        mime: 'application/octet-stream',
        at: Date.now(),
        ownerId: sanitizeClientId(req.headers['x-client-id'] || url.searchParams.get('client')),
        ownerLabel: sanitizeLabel(req.headers['x-client-label'] || 'DEVICE'),
        uploadId: crypto.randomUUID().toString('hex').substring(0, 16),
        roomCode: room.code,
        path: filePath,
      });
    } catch (error) {
      console.error('Failed to save folder file:', error);
    }
  }

  // Broadcast each uploaded file
  for (const file of uploadedFiles) {
    broadcastFileEvent(room, 'file:add', publicFile(file));
  }

  // Clean up empty folder if no files saved
  if (uploadedFiles.length === 0) {
    await fsp.rm(folderDir, { recursive: true, force: true });
    sendJson(res, 400, { error: 'No files were uploaded from the folder.' });
    return;
  }

  sendJson(res, 201, {
    ok: true,
    folder: sanitizedFolderName,
    files: uploadedFiles.length,
    fileDetails: uploadedFiles.map(f => publicFile(f)),
  });
}

async function handleFolderUploadWithoutLength(req, res, folderDir) {
  const fields = {};
  const files = [];

  // Parse multipart form data without content-length
  const contentType = req.headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary=(.+)/);
  const boundary = boundaryMatch ? `--${boundaryMatch[1]}` : null;

  if (!boundary) {
    await fsp.rm(folderDir, { recursive: true, force: true });
    sendJson(res, 400, { error: 'Missing boundary in content-type.' });
    return;
  }

  try {
    const bodyChunks = [];
    req.on('data', (chunk) => bodyChunks.push(chunk));
    req.on('end', async () => {
      const body = Buffer.concat(bodyChunks).toString('utf-8');
      const parts = body.split(boundary).filter(part => part.trim());
      
      for (const part of parts) {
        if (part.includes('filename="')) {
          const filenameMatch = part.match(/filename="([^"]+)"/);
          const filename = filenameMatch ? filenameMatch[1] : 'upload.bin';
          const fileDataMatch = part.split('\r\n\r\n');
          const fileData = fileDataMatch.length > 1 ? fileDataMatch[fileDataMatch.length - 1] : '';
          const cleanData = fileData.replace(/\r\n--/g, '').trim();
          files.push({
            name: safeFileName(filename) || `file-${files.length}`,
            data: Buffer.from(cleanData, 'utf-8'),
          });
        } else if (part.includes('name="')) {
          const fieldMatch = part.match(/name="([^"]+)"/);
          if (fieldMatch) {
            const fieldName = fieldMatch[1];
            const valueMatch = part.split(`\r\n\r\n`).pop();
            const valueEnd = valueMatch?.indexOf('\r\n--');
            const value = valueEnd !== -1 ? valueMatch.substring(0, valueEnd) : valueMatch || '';
            fields[fieldName] = value;
          }
        }
      }

      // Save each file to the folder
      const uploadedFiles = [];
      for (const file of files) {
        const filePath = path.join(folderDir, file.name);
        try {
          await fsp.writeFile(filePath, file.data);
          uploadedFiles.push({
            id: crypto.randomUUID(),
            name: file.name,
            size: file.data.length,
            mime: 'application/octet-stream',
            at: Date.now(),
            ownerId: sanitizeClientId(req.headers['x-client-id'] || url.searchParams.get('client')),
            ownerLabel: sanitizeLabel(req.headers['x-client-label'] || 'DEVICE'),
            uploadId: crypto.randomUUID().toString('hex').substring(0, 16),
            roomCode: room.code,
            path: filePath,
          });
          room.files.set(filePath, {
            id: crypto.randomUUID(),
            name: file.name,
            size: file.data.length,
            mime: 'application/octet-stream',
            at: Date.now(),
            ownerId: sanitizeClientId(req.headers['x-client-id'] || url.searchParams.get('client')),
            ownerLabel: sanitizeLabel(req.headers['x-client-label'] || 'DEVICE'),
            uploadId: crypto.randomUUID().toString('hex').substring(0, 16),
            roomCode: room.code,
            path: filePath,
          });
          filesById.set(`${filePath}-${crypto.randomUUID()}`, {
            id: crypto.randomUUID(),
            name: file.name,
            size: file.data.length,
            mime: 'application/octet-stream',
            at: Date.now(),
            ownerId: sanitizeClientId(req.headers['x-client-id'] || url.searchParams.get('client')),
            ownerLabel: sanitizeLabel(req.headers['x-client-label'] || 'DEVICE'),
            uploadId: crypto.randomUUID().toString('hex').substring(0, 16),
            roomCode: room.code,
            path: filePath,
          });
        } catch (error) {
          console.error('Failed to save folder file:', error);
        }
      }

      // Broadcast each uploaded file
      for (const file of uploadedFiles) {
        broadcastFileEvent(room, 'file:add', publicFile(file));
      }

      if (uploadedFiles.length === 0) {
        await fsp.rm(folderDir, { recursive: true, force: true });
        sendJson(res, 400, { error: 'No files were uploaded from the folder.' });
      } else {
        sendJson(res, 201, {
          ok: true,
          folder: url.searchParams.get('name') || 'untitled-folder',
          files: uploadedFiles.length,
          fileDetails: uploadedFiles.map(f => publicFile(f)),
        });
      }
    });
  } catch (error) {
    await fsp.rm(folderDir, { recursive: true, force: true });
    sendJson(res, 500, { error: 'Failed to process folder upload.' });
  }
}

function publicOffer(offer) {
  return {
    id: offer.id,
    from: offer.from,
    fromLabel: offer.fromLabel,
    to: offer.to,
    name: offer.name,
    size: offer.size,
    mime: offer.mime,
    at: offer.at,
  };
}

async function handleOffer(req, res, url, room) {
  const rawName = url.searchParams.get('name');
  const to = sanitizeClientId(url.searchParams.get('to'));
  if (!rawName || !to) {
    sendJson(res, 400, { error: 'Missing file name or target device.' });
    return;
  }

  const lengthHeader = req.headers['content-length'];
  if (lengthHeader === undefined) {
    sendJson(res, 411, { error: 'Content-Length is required.' });
    return;
  }

  const declaredSize = Number(lengthHeader);
  if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
    sendJson(res, 400, { error: 'Invalid Content-Length.' });
    return;
  }
  if (declaredSize > MAX_FILE_BYTES) {
    sendJson(res, 413, {
      error: `File is too large. The limit is ${formatBytes(MAX_FILE_BYTES)}.`,
    });
    req.resume();
    return;
  }

  const name = safeFileName(rawName);
  const rawType = String(url.searchParams.get('type') || '').toLowerCase();
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(rawType)
    ? rawType
    : 'application/octet-stream';

  const from = sanitizeClientId(
    req.headers['x-client-id'] || url.searchParams.get('client'),
  );
  const fromLabel = sanitizeLabel(
    req.headers['x-client-label'] || room.clients.get(from)?.label || 'DEVICE',
  );

  const id = crypto.randomUUID();
  const filePath = path.join(UPLOAD_DIR, `offer-${id}.bin`);

  let received = 0;
  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      received += chunk.length;
      if (received > MAX_FILE_BYTES) {
        callback(new Error('FILE_TOO_LARGE'));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(req, limiter, fs.createWriteStream(filePath, { flags: 'wx' }));
  } catch (error) {
    fsp.unlink(filePath).catch(() => {});
    if (res.writableEnded || res.destroyed) return;
    sendJson(res, 400, { error: 'Offer upload failed or was interrupted.' });
    return;
  }

  if (received !== declaredSize) {
    fsp.unlink(filePath).catch(() => {});
    sendJson(res, 400, { error: 'Offer upload was incomplete.' });
    return;
  }

  const offer = {
    id,
    from,
    fromLabel,
    to,
    name,
    size: received,
    mime,
    at: Date.now(),
    path: filePath,
  };
  offersById.set(id, offer);

  sendToClient(room, to, 'offer:incoming', publicOffer(offer));
  sendToClient(room, from, 'offer:sent', publicOffer(offer));
  sendJson(res, 201, { ok: true, offer: publicOffer(offer) });
}

async function resolveOffer(req, res, room, offerId, accept) {
  const offer = offersById.get(offerId);
  if (!offer) {
    sendJson(res, 404, { error: 'Offer not found or already handled.' });
    return;
  }

  const viewer = sanitizeClientId(req.headers['x-client-id']);
  if (viewer && viewer !== offer.to && viewer !== offer.from) {
    sendJson(res, 403, { error: 'This offer belongs to another device.' });
    return;
  }

  offersById.delete(offerId);

  if (!accept) {
    fsp.unlink(offer.path).catch(() => {});
    sendToClient(room, offer.from, 'offer:declined', { id: offerId });
    sendToClient(room, offer.to, 'offer:resolved', { id: offerId });
    sendJson(res, 200, { ok: true, accepted: false });
    return;
  }

  const fileId = crypto.randomUUID();
  const finalPath = path.join(UPLOAD_DIR, `${fileId}.bin`);
  try {
    await fsp.rename(offer.path, finalPath);
  } catch {
    await fsp.copyFile(offer.path, finalPath).catch(() => {});
    fsp.unlink(offer.path).catch(() => {});
  }

  const file = {
    id: fileId,
    name: offer.name,
    size: offer.size,
    mime: offer.mime,
    at: Date.now(),
    ownerId: offer.from,
    ownerLabel: offer.fromLabel,
    uploadId: offerId,
    roomCode: room.code,
    path: finalPath,
  };
  room.files.set(fileId, file);
  filesById.set(fileId, file);
  broadcastFileEvent(room, 'file:add', publicFile(file));
  sendToClient(room, offer.from, 'offer:accepted', { id: offerId, fileId });
  sendToClient(room, offer.to, 'offer:resolved', { id: offerId, fileId });
  sendJson(res, 200, { ok: true, accepted: true, file: publicFile(file) });
}

function isMobileRequest(req) {
  const ua = String(req.headers['user-agent'] || '');
  return /Mobi|Android|iPhone|iPad|iPod|Tablet|Silk/i.test(ua);
}

function createPairing() {
  const token = crypto.randomBytes(16).toString('hex');
  pairsByToken.set(token, {
    token,
    createdAt: Date.now(),
    claimedBy: null,
    label: null,
    type: null,
  });
  return token;
}

async function handlePairing(req, res, url, pathname, method) {
  if (pathname === '/api/pair' && method === 'POST') {
    const token = createPairing();
    sendJson(res, 201, { token });
    return true;
  }

  const statusMatch = pathname.match(/^\/api\/pair\/([a-f0-9]{32})$/);
  if (statusMatch && method === 'GET') {
    const pair = pairsByToken.get(statusMatch[1]);
    if (!pair) {
      sendJson(res, 404, { error: 'Pairing request not found.' });
      return true;
    }
    sendJson(res, 200, {
      claimed: Boolean(pair.claimedBy),
      label: pair.label,
      type: pair.type,
    });
    return true;
  }

  const claimMatch = pathname.match(/^\/api\/pair\/([a-f0-9]{32})\/claim$/);
  if (claimMatch && method === 'POST') {
    const pair = pairsByToken.get(claimMatch[1]);
    if (!pair) {
      sendJson(res, 404, { error: 'Pairing request not found.' });
      return true;
    }
    if (Date.now() - pair.createdAt > 5 * 60 * 1000) {
      pairsByToken.delete(pair.token);
      sendJson(res, 410, { error: 'Pairing request expired.' });
      return true;
    }
    if (!isMobileRequest(req)) {
      sendJson(res, 403, { error: 'Scan this QR with a phone.' });
      return true;
    }

    const clientId = sanitizeClientId(url.searchParams.get('client'));
    const label = sanitizeLabel(url.searchParams.get('label') || 'PHONE');
    const type = sanitizeLabel(url.searchParams.get('type') || 'PHONE');
    touchDevice(publicRoom, clientId, label, type);
    pair.claimedBy = clientId;
    pair.label = label;
    pair.type = type;
    broadcastDevices(publicRoom);

    sendJson(res, 200, { ok: true, label, type });
    return true;
  }

  return false;
}

async function handleDownload(req, res, fileId) {
  const file = filesById.get(fileId);
  if (!file) {
    sendText(res, 404, 'File not found or expired.');
    return;
  }

  let stat;
  try {
    stat = await fsp.stat(file.path);
  } catch {
    removeFile(file);
    sendText(res, 404, 'File not found or expired.');
    return;
  }

  res.writeHead(200, {
    'Content-Type': file.mime,
    'Content-Length': stat.size,
    'Content-Disposition': contentDisposition(file.name),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(file.path);
  stream.on('error', () => {
    try {
      res.destroy();
    } catch {
      // Already gone.
    }
  });
  stream.pipe(res);
}

async function handlePurge(req, res, room) {
  const clientId = sanitizeClientId(req.headers['x-client-id']);
  const files = [...room.files.values()];
  room.files.clear();

  for (const file of files) {
    filesById.delete(file.id);
    try {
      await fsp.unlink(file.path);
    } catch {
      // Already gone.
    }
  }

  broadcast(room, 'files:cleared', { by: clientId });
  sendJson(res, 200, { ok: true, removed: files.length });
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed.');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, 'Bad request.');
    return;
  }

  const relativePath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relativePath);

  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendText(res, 403, 'Forbidden.');
    return;
  }

  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    sendText(res, 404, 'Not found.');
    return;
  }

  if (!stat.isFile()) {
    sendText(res, 404, 'Not found.');
    return;
  }

  const extension = path.extname(filePath).toLowerCase();
  const cacheControl =
    extension === '.ttf' || extension === '.woff2'
      ? 'public, max-age=86400'
      : extension === '.html'
        ? 'no-store'
        : 'public, max-age=300';

  res.writeHead(200, {
    'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    try {
      res.destroy();
    } catch {
      // Already gone.
    }
  });
  stream.pipe(res);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendText(res, 400, 'Bad request.');
    return;
  }

  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    if (pathname === '/api/info' && method === 'GET') {
      sendJson(res, 200, {
        port: PORT,
        urls: lanUrls(),
        maxFileBytes: MAX_FILE_BYTES,
        fileTtlMs: FILE_TTL_MS,
      });
      return;
    }

    if (
      (pathname === '/api/pair' && method === 'POST') ||
      (pathname.startsWith('/api/pair/') &&
        (method === 'GET' || method === 'POST'))
    ) {
      if (await handlePairing(req, res, url, pathname, method)) return;
    }

    if (pathname === '/api/state' && method === 'GET') {
      sendJson(res, 200, {
        peers: publicRoom.clients.size,
        files: publicRoom.files.size,
      });
      return;
    }

    if (pathname === '/api/events' && method === 'GET') {
      handleEvents(req, res, url, publicRoom);
      return;
    }

    if (pathname === '/api/devices' && method === 'GET') {
      sendJson(res, 200, { devices: deviceList(publicRoom) });
      return;
    }

    if (pathname === '/api/register' && method === 'POST') {
      touchDevice(
        publicRoom,
        url.searchParams.get('id'),
        url.searchParams.get('label'),
        url.searchParams.get('type'),
      );
      sendJson(res, 200, { ok: true, devices: deviceList(publicRoom) });
      return;
    }

    if (pathname === '/api/upload' && method === 'POST') {
      await handleUpload(req, res, url, publicRoom);
      return;
    }

    if (pathname === '/api/upload/folder' && method === 'POST') {
      await handleFolderUpload(req, res, url, publicRoom);
      return;
    }

    if (pathname === '/api/offer' && method === 'POST') {
      await handleOffer(req, res, url, publicRoom);
      return;
    }

    if (pathname === '/api/offers' && method === 'GET') {
      const clientId = sanitizeClientId(url.searchParams.get('client'));
      const list = [...offersById.values()]
        .filter((offer) => !clientId || offer.to === clientId || offer.from === clientId)
        .sort((a, b) => a.at - b.at)
        .map(publicOffer);
      sendJson(res, 200, { offers: list });
      return;
    }

    const offerMatch = pathname.match(
      /^\/api\/offers\/([A-Za-z0-9-]{8,64})\/(accept|decline)$/,
    );
    if (offerMatch && method === 'POST') {
      await resolveOffer(req, res, publicRoom, offerMatch[1], offerMatch[2] === 'accept');
      return;
    }

    if (pathname === '/api/purge' && method === 'DELETE') {
      await handlePurge(req, res, publicRoom);
      return;
    }

    const fileMatch = pathname.match(/^\/api\/files\/([A-Za-z0-9-]{8,64})$/);
    if (fileMatch && (method === 'GET' || method === 'HEAD')) {
      await handleDownload(req, res, fileMatch[1]);
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }

    await serveStatic(req, res, pathname);
  } catch (error) {
    console.error('Request failed:', error);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Something went wrong on the server.' });
    } else {
      res.destroy();
    }
  }
});

server.on('clientError', (error, socket) => {
  if (!socket.writable) return;
  socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use.`);
    console.error(`  Try:  set PORT=3001 && node server.js\n`);
  } else {
    console.error('\n  Server error:', error);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  // Only clear leftovers once we know this process owns the port.
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });

  const urls = lanUrls();
  const line = '-'.repeat(54);

  console.log(`\n  ${line}`);
  console.log('  LAN//DROP  //  local file sharing');
  console.log(`  ${line}`);
  console.log(`  On this computer   http://localhost:${PORT}`);
  if (urls.length > 0) {
    for (const entry of urls) {
      console.log(`  On your WiFi       ${entry.url}   (${entry.interface})`);
    }
  } else {
    console.log('  No LAN address found. Check your WiFi connection.');
  }
  console.log(`  ${line}`);
  console.log('  Open any WiFi address on another device — no code needed.');
  console.log('  Everyone on this WiFi shares the same file space.');
  console.log('  Files are stored locally and auto-delete after 12 hours.');
  console.log(`  ${line}\n`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n  Shutting down, clearing shared files...');
  for (const offer of offersById.values()) {
    fsp.unlink(offer.path).catch(() => {});
  }
  offersById.clear();
  for (const room of [...rooms.values()]) {
    if (room.code === PUBLIC_ROOM_CODE) {
      for (const file of room.files.values()) {
        filesById.delete(file.id);
        fsp.unlink(file.path).catch(() => {});
      }
      room.files.clear();
      for (const client of room.clients.values()) {
        try { client.res.end(); } catch { }
      }
      room.clients.clear();
    } else {
      destroyRoom(room);
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
