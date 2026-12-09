'use strict';

/**
 * LAN//DROP client
 * No frameworks, no build step.
 */

const $ = (id) => document.getElementById(id);

const DEFAULT_HINT =
  'Open this same address on any device on your WiFi. Everyone shares one file space — no code needed.';

const deviceIdentity = loadDeviceIdentity();

const state = {
  clientId: deviceIdentity.id,
  deviceLabel: deviceIdentity.name,
  deviceType: detectDevice(),
  files: [],
  peers: [],
  devices: [],
  pending: new Map(),
  info: null,
  es: null,
  status: 'connecting',
  limits: {
    maxFileBytes: 2 * 1024 * 1024 * 1024,
    fileTtlMs: 12 * 60 * 60 * 1000,
  },
  flashId: null,
};

let uploadBusy = false;
let progressFrame = 0;
let toastTimer = 0;
let shownOfflineHint = false;
let dragDepth = 0;

const els = {
  status: $('status'),
  statusLabel: $('status-label'),
  themeToggle: $('theme-toggle'),
  themeLabel: $('theme-label'),
  qr: $('qr'),
  lanUrl: $('lan-url'),
  peers: $('peers'),
  dropzone: $('dropzone'),
  fileInput: $('file-input'),
  uploadCount: $('upload-count'),
  fileCount: $('file-count'),
  purge: $('purge'),
  empty: $('empty'),
  fileList: $('file-list'),
  filesNote: $('files-note'),
  toast: $('toast'),
};

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */

function boot() {
  applyTheme(document.documentElement.dataset.theme, false);

  const year = $('year');
  if (year) year.textContent = String(new Date().getFullYear());

  bindTheme();
  bindDropzone();
  bindPurge();

  renderPeers();
  renderFiles();
  updateLimitCopy();
  setStatus('connecting');

  loadInfo();
  connectEvents();
  document.title = 'LAN//DROP';

  const url = new URL(location.href);
  if (url.searchParams.has('room')) {
    url.searchParams.delete('room');
    history.replaceState(null, '', url);
  }
}

/* --------------------------------------------------------------------------
   Server-sent events
   -------------------------------------------------------------------------- */

function connectEvents() {
  if (state.es) state.es.close();

  const params = new URLSearchParams({
    client: state.clientId,
    label: state.deviceLabel,
    type: state.deviceType,
  });
  const es = new EventSource(`/api/events?${params.toString()}`);
  state.es = es;

  es.addEventListener('open', () => {
    setStatus('live');
  });

  es.addEventListener('init', (event) => {
    const data = parseEvent(event);
    if (!data) return;

    shownOfflineHint = false;
    state.files = Array.isArray(data.files) ? data.files : [];
    state.peers = Array.isArray(data.peers) ? data.peers : [];
    state.devices = Array.isArray(data.devices) ? data.devices : [];

    if (data.limits && Number.isFinite(data.limits.maxFileBytes)) {
      state.limits.maxFileBytes = data.limits.maxFileBytes;
    }
    if (data.limits && Number.isFinite(data.limits.fileTtlMs)) {
      state.limits.fileTtlMs = data.limits.fileTtlMs;
    }

    setStatus('live');
    updateLimitCopy();
    renderPeers();
    renderFiles();
    pumpQueue();
  });

  es.addEventListener('peers', (event) => {
    const data = parseEvent(event);
    if (!data || !Array.isArray(data.peers)) return;
    state.peers = data.peers;
    renderPeers();
  });

  es.addEventListener('devices', (event) => {
    const data = parseEvent(event);
    if (!data || !Array.isArray(data.devices)) return;
    state.devices = data.devices;
  });

  es.addEventListener('file:add', (event) => {
    const file = parseEvent(event);
    if (!file || !file.id) return;

    if (file.uploadId) state.pending.delete(file.uploadId);

    const existed = state.files.some((item) => item.id === file.id);
    if (!existed) {
      state.files.push(file);
      state.files.sort((a, b) => b.at - a.at);
      state.flashId = file.id;

      if (file.ownerId !== state.clientId) {
        showToast(`INCOMING / ${shorten(file.name, 38)}`);
      }
    }

    renderFiles();
  });

  es.addEventListener('file:remove', (event) => {
    const data = parseEvent(event);
    if (!data || !data.id) return;
    state.files = state.files.filter((item) => item.id !== data.id);
    renderFiles();
  });

  es.addEventListener('files:cleared', (event) => {
    const data = parseEvent(event);
    state.files = [];
    renderFiles();
    if (!data || data.by !== state.clientId) {
      showToast('ALL FILES PURGED BY ANOTHER DEVICE');
    }
  });

  es.addEventListener('error', () => {
    if (es.readyState === 2) {
      setStatus('offline');
      if (!shownOfflineHint) {
        shownOfflineHint = true;
        showToast('CONNECTION LOST — RELOAD TO RECONNECT');
        showToast('CONNECTION LOST');
      }
    } else {
      setStatus('connecting');
    }
  });
}


/* --------------------------------------------------------------------------
   Uploads
   -------------------------------------------------------------------------- */

function bindDropzone() {
  els.dropzone.addEventListener('click', () => {
    els.fileInput.click();
  });

  els.fileInput.addEventListener('change', () => {
    enqueueFiles(els.fileInput.files);
    els.fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((type) => {
    els.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (type === 'dragenter') dragDepth += 1;
      els.dropzone.classList.add('is-over');
    });
  });

  ['dragleave', 'dragend'].forEach((type) => {
    els.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      event.stopPropagation();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) els.dropzone.classList.remove('is-over');
    });
  });

  els.dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth = 0;
    els.dropzone.classList.remove('is-over');
    if (event.dataTransfer && event.dataTransfer.files.length > 0) {
      enqueueFiles(event.dataTransfer.files);
    }
  });

  // Stop the browser from opening files dropped outside the drop zone.
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());
}

function enqueueFiles(fileList) {
  if (!fileList || fileList.length === 0) return;

  const max = state.limits.maxFileBytes;
  let added = 0;

  for (const file of Array.from(fileList)) {
    if (!(file instanceof File)) continue;

    if (file.size > max) {
      showToast(
        `${formatBytes(file.size)} IS TOO BIG / LIMIT ${formatBytes(max)}`,
        4200,
      );
      continue;
    }

    if (state.pending.size >= 50) {
      showToast('UPLOAD QUEUE IS FULL / WAIT FOR IT TO FINISH');
      break;
    }

    const id = makeId();
    state.pending.set(id, {
      id,
      file,
      name: file.name,
      type: file.type || 'application/octet-stream',
      size: file.size,
      progress: 0,
      status: 'queued',
    });
    added += 1;
  }

  if (added === 0) return;
  renderFiles();
  pumpQueue();
}

function pumpQueue() {
  if (uploadBusy) return;

  const next = [...state.pending.values()].find((item) => item.status === 'queued');
  if (!next) return;

  uploadBusy = true;
  next.status = 'uploading';
  renderFiles();

  uploadFile(next)
    .then((file) => {
      state.pending.delete(next.id);
      if (file && file.id && !state.files.some((item) => item.id === file.id)) {
        state.files.push(file);
        state.files.sort((a, b) => b.at - a.at);
      }
      renderFiles();
    })
    .catch((error) => {
      next.status = 'failed';
      next.error = error instanceof Error ? error.message : 'Upload failed.';
      next.progress = 0;
      renderFiles();
      showToast(`UPLOAD FAILED / ${shorten(next.name, 30)}`, 4200);

      window.setTimeout(() => {
        if (state.pending.get(next.id) === next) {
          state.pending.delete(next.id);
          renderFiles();
        }
      }, 5000);
    })
    .finally(() => {
      uploadBusy = false;
      pumpQueue();
    });
}

function uploadFile(item) {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({
      name: item.name,
      type: item.type,
    });
    const xhr = new XMLHttpRequest();

    xhr.open(
      'POST',
      `/api/upload?${query.toString()}`,
    );
    xhr.setRequestHeader('x-client-id', state.clientId);
    xhr.setRequestHeader('x-client-label', state.deviceLabel);
    xhr.setRequestHeader('x-upload-id', item.id);

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable) return;
      item.progress = Math.min(1, event.loaded / event.total);
      scheduleProgressPaint(item);
    });

    xhr.addEventListener('load', () => {
      let payload = null;
      try {
        payload = JSON.parse(xhr.responseText || '{}');
      } catch {
        payload = null;
      }

      if (xhr.status === 201 && payload && payload.file) {
        item.progress = 1;
        paintPendingRow(item);
        resolve(payload.file);
        return;
      }

      reject(
        new Error(
          (payload && payload.error) || `Upload failed (HTTP ${xhr.status}).`,
        ),
      );
    });

    xhr.addEventListener('error', () => reject(new Error('Network error.')));
    xhr.addEventListener('abort', () => reject(new Error('Upload cancelled.')));

    xhr.send(item.file);
  });
}

function scheduleProgressPaint(item) {
  if (progressFrame) return;
  progressFrame = window.requestAnimationFrame(() => {
    progressFrame = 0;
    paintPendingRow(item);
  });
}

function paintPendingRow(item) {
  const row = document.getElementById(`upload-${item.id}`);
  if (!row) return;

  const percent = Math.round(item.progress * 100);
  const fill = row.querySelector('.progress__fill');
  const label = row.querySelector('.file__pct');
  const progress = row.querySelector('.progress');

  if (fill) fill.style.width = `${percent}%`;
  if (label) label.textContent = `${percent}%`;
  if (progress) progress.setAttribute('aria-valuenow', String(percent));
}

/* --------------------------------------------------------------------------
   Rendering
   -------------------------------------------------------------------------- */

function renderPeers() {
  if (!els.peers) return;
  els.peers.replaceChildren();

  if (!state.peers.length) {
    const empty = document.createElement('span');
    empty.className = 'peers__none';
    empty.textContent =
      state.status === 'live' ? 'ONLY YOU HERE' : 'WAITING FOR CONNECTION';
    els.peers.appendChild(empty);
    return;
  }

  const peers = [...state.peers].sort((a, b) => {
    if (a.id === state.clientId) return -1;
    if (b.id === state.clientId) return 1;
    return String(a.label).localeCompare(String(b.label));
  });

  const visible = peers.slice(0, 4);
  for (const peer of visible) {
    const chip = document.createElement('span');
    const isSelf = peer.id === state.clientId;
    chip.className = isSelf ? 'peer peer--self' : 'peer';
    chip.textContent = isSelf
      ? `YOU / ${peer.label || state.deviceLabel}`
      : peer.label || 'DEVICE';
    els.peers.appendChild(chip);
  }

  if (peers.length > visible.length) {
    const more = document.createElement('span');
    more.className = 'peer';
    more.textContent = `+${peers.length - visible.length} MORE`;
    els.peers.appendChild(more);
  }
}

function renderFiles() {
  if (!els.fileList) return;
  els.fileList.replaceChildren();

  const pendingItems = [...state.pending.values()];
  for (const item of pendingItems) {
    els.fileList.appendChild(pendingRow(item));
  }

  state.files.forEach((file, index) => {
    els.fileList.appendChild(fileRow(file, index + 1));
  });

  const total = state.files.length + pendingItems.length;
  els.fileCount.textContent = `${total} ITEM${total === 1 ? '' : 'S'}`;
  els.empty.hidden = total > 0;
  els.purge.disabled = state.files.length === 0;
  els.uploadCount.textContent = pendingItems.length
    ? `${pendingItems.length} IN QUEUE`
    : 'READY';

  state.flashId = null;
}

function fileRow(file, index) {
  const row = document.createElement('li');
  row.className = 'file';
  if (file.id === state.flashId) row.classList.add('file--new');

  const number = document.createElement('span');
  number.className = 'file__index';
  number.textContent = String(index).padStart(2, '0');

  const body = document.createElement('div');
  body.className = 'file__body';

  const name = document.createElement('span');
  name.className = 'file__name';
  name.textContent = file.name;
  name.title = file.name;

  const meta = document.createElement('div');
  meta.className = 'file__meta';
  appendMeta(meta, formatBytes(file.size));
  appendMeta(
    meta,
    file.ownerId === state.clientId ? 'FROM YOU' : `FROM ${file.ownerLabel || 'DEVICE'}`,
  );
  appendMeta(meta, formatTime(file.at));

  body.append(name, meta);

  const download = document.createElement('a');
  download.className = 'file__get';
  download.href = `/api/files/${encodeURIComponent(file.id)}?by=${encodeURIComponent(state.clientId)}`;
  download.setAttribute('download', file.name);
  download.setAttribute('aria-label', `Download ${file.name}`);
  download.append(document.createTextNode('GET '));
  const arrow = document.createElement('span');
  arrow.textContent = '↓';
  arrow.setAttribute('aria-hidden', 'true');
  download.appendChild(arrow);

  row.append(number, body, download);
  return row;
}

function pendingRow(item) {
  const row = document.createElement('li');
  row.className = 'file file--pending';
  row.id = `upload-${item.id}`;
  if (item.status === 'failed') row.classList.add('file--failed');

  const number = document.createElement('span');
  number.className = 'file__index';
  number.textContent = 'UP';

  const body = document.createElement('div');
  body.className = 'file__body';

  const name = document.createElement('span');
  name.className = 'file__name';
  name.textContent = item.name;

  const meta = document.createElement('div');
  meta.className = 'file__meta';
  appendMeta(meta, formatBytes(item.size));
  appendMeta(
    meta,
    item.status === 'failed'
      ? 'UPLOAD FAILED'
      : item.status === 'queued'
        ? 'QUEUED'
        : 'SENDING',
  );

  const progress = document.createElement('div');
  progress.className = 'progress';
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-label', `Uploading ${item.name}`);
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '100');
  progress.setAttribute('aria-valuenow', String(Math.round(item.progress * 100)));

  const fill = document.createElement('span');
  fill.className = 'progress__fill';
  fill.style.width = `${Math.round(item.progress * 100)}%`;
  progress.appendChild(fill);

  body.append(name, meta);
  if (item.status !== 'failed') body.appendChild(progress);

  const percent = document.createElement('span');
  percent.className = 'file__pct';
  percent.textContent =
    item.status === 'failed' ? 'ERR' : `${Math.round(item.progress * 100)}%`;

  row.append(number, body, percent);
  return row;
}

function appendMeta(container, text) {
  if (container.childNodes.length > 0) {
    const separator = document.createElement('span');
    separator.className = 'meta-sep';
    separator.textContent = '/';
    container.appendChild(separator);
  }
  const span = document.createElement('span');
  span.textContent = text;
  container.appendChild(span);
}

/* --------------------------------------------------------------------------
   Join URL, QR, server info
   -------------------------------------------------------------------------- */

async function loadInfo() {
  try {
    const response = await fetch('/api/info', { cache: 'no-store' });
    if (!response.ok) throw new Error('Info request failed.');
    const data = await response.json();
    state.info = data;

    if (Number.isFinite(data.maxFileBytes)) {
      state.limits.maxFileBytes = data.maxFileBytes;
    }
    if (Number.isFinite(data.fileTtlMs)) {
      state.limits.fileTtlMs = data.fileTtlMs;
    }
    updateLimitCopy();
  } catch {
    state.info = null;
  }

  updateJoinUI();
}

function getBaseUrl() {
  const host = location.hostname;
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]';

  if (isLocal && state.info && Array.isArray(state.info.urls) && state.info.urls[0]) {
    return String(state.info.urls[0].url).replace(/\/+$/, '');
  }
  return location.origin;
}

function getJoinUrl() {
  return getBaseUrl();
}

function updateJoinUI() {
  const joinUrl = getJoinUrl();

  try {
    const parsed = new URL(joinUrl);
    els.lanUrl.textContent = parsed.host;
    els.lanUrl.title = joinUrl;
  } catch {
    els.lanUrl.textContent = joinUrl;
  }

  if (typeof window.qrcode !== 'function') {
    els.qr.innerHTML = '<span class="qr__placeholder">QR UNAVAILABLE</span>';
    return;
  }

  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(joinUrl);
    qr.make();
    els.qr.innerHTML = qr.createSvgTag({
      cellSize: 4,
      margin: 2,
      scalable: true,
      alt: 'Scan to open LAN//DROP on another device',
    });
  } catch {
    els.qr.innerHTML = '<span class="qr__placeholder">QR FAILED</span>';
  }
}

function updateLimitCopy() {
  const hours = Math.max(1, Math.round(state.limits.fileTtlMs / 3600000));
  els.filesNote.textContent = `FILES AUTO-DELETE AFTER ${hours} HOUR${
    hours === 1 ? '' : 'S'
  } OR WHEN YOU PURGE.`;
}

/* --------------------------------------------------------------------------
   Purge
   -------------------------------------------------------------------------- */

function bindPurge() {
  els.purge.addEventListener('click', async () => {
    if (els.purge.disabled) return;

    const ok = window.confirm(
      'Purge every file for all devices? This cannot be undone.',
    );
    if (!ok) return;

    els.purge.disabled = true;

    try {
      const response = await fetch('/api/purge', {
        method: 'DELETE',
        headers: { 'x-client-id': state.clientId },
      });
      if (!response.ok) throw new Error('Purge failed.');

      state.files = [];
      renderFiles();
      showToast('ALL FILES PURGED');
    } catch {
      showToast('PURGE FAILED');
      els.purge.disabled = state.files.length === 0;
    }
  });
}

/* --------------------------------------------------------------------------
   Theme
   -------------------------------------------------------------------------- */

function bindTheme() {
  els.themeToggle.addEventListener('click', () => {
    const next =
      document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
  });

  try {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', (event) => {
      let saved = null;
      try {
        saved = localStorage.getItem('landrop-theme');
      } catch {
        saved = null;
      }
      if (!saved) applyTheme(event.matches ? 'dark' : 'light', false);
    });
  } catch {
    // Old browser; the toggle still works.
  }
}

function applyTheme(theme, persist) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;

  els.themeLabel.textContent = next === 'dark' ? 'LIGHT' : 'DARK';
  els.themeToggle.setAttribute(
    'aria-label',
    `Switch to ${next === 'dark' ? 'light' : 'dark'} mode`,
  );

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#071008' : '#e7ffdc');

  if (persist) {
    try {
      localStorage.setItem('landrop-theme', next);
    } catch {
      // Private mode, storage disabled, etc.
    }
  }
}

/* --------------------------------------------------------------------------
   Utilities
   -------------------------------------------------------------------------- */

function setStatus(status) {
  state.status = status;
  els.status.dataset.state = status;
  els.statusLabel.textContent =
    status === 'live' ? 'LIVE' : status === 'offline' ? 'OFFLINE' : 'CONNECTING';
}

function showToast(message, duration) {
  window.clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  toastTimer = window.setTimeout(
    () => els.toast.classList.remove('is-visible'),
    duration || 2800,
  );
}

function parseEvent(event) {
  try {
    return JSON.parse(event.data);
  } catch {
    return null;
  }
}

function makeId() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
  } catch {
    // Fall through.
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cleanDeviceName(value) {
  return (
    String(value || '')
      .toUpperCase()
      .replace(/[^A-Z0-9 _-]/g, '')
      .trim()
      .slice(0, 16) || 'DEVICE'
  );
}

function loadDeviceIdentity() {
  let id = '';
  let name = '';

  try {
    id = localStorage.getItem('landrop-device-id') || '';
  } catch {
    id = '';
  }

  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) {
    id = makeId();
    try {
      localStorage.setItem('landrop-device-id', id);
    } catch {
      // Storage disabled; this tab still gets a stable-enough id.
    }
  }

  try {
    name = localStorage.getItem('landrop-device-name') || '';
  } catch {
    name = '';
  }

  return { id, name: cleanDeviceName(name || detectDevice()) };
}

function saveDeviceName(name) {
  const clean = cleanDeviceName(name);
  state.deviceLabel = clean;

  try {
    localStorage.setItem('landrop-device-name', clean);
  } catch {
    // Storage disabled; the name lasts for this session.
  }

  connectEvents();
  renderPeers();
}

function detectDevice() {
  const ua = navigator.userAgent;
  const touchMac =
    /Macintosh/i.test(ua) && navigator.maxTouchPoints && navigator.maxTouchPoints > 1;

  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || touchMac) return 'TABLET';
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return 'TABLET';
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return 'PHONE';
  return 'DESKTOP';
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

function formatTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date
    .toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    .toUpperCase();
}

function shorten(text, max) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to the old way.
  }

  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

// Reconnect after a bfcache restore.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    shownOfflineHint = false;
    connectEvents();
  }
});

window.addEventListener('pagehide', () => {
  if (state.es) state.es.close();
});

boot();
