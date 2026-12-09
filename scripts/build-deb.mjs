/**
 * Builds a single lan-drop .deb without needing dpkg-deb on Windows.
 * Writes a plain USTAR tar.gz and an ar archive directly.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'apt-build');
const debFile = path.join(output, 'lan-drop_1.0.0_amd64.deb');
const version = '1.0.0';

function octal(value, length) {
  return String(value.toString(8)).padStart(length - 1, '0').slice(-(length - 1)) + '\0';
}

function header(name, size, mode, type) {
  const buffer = Buffer.alloc(512, 0);
  let prefix = '';
  let entryName = name.replace(/\\/g, '/').replace(/^\/+/, '');
  if (Buffer.byteLength(entryName) > 100) {
    const parts = entryName.split('/');
    let index = 1;
    while (Buffer.byteLength(parts.slice(0, index).join('/')) + 1 <= 155) index += 1;
    prefix = parts.slice(0, index - 1).join('/');
    entryName = parts.slice(index - 1).join('/');
  }
  buffer.write(entryName, 0, 100, 'utf8');
  buffer.write(octal(mode, 8), 100, 8, 'ascii');
  buffer.write(octal(0, 8), 108, 8, 'ascii');
  buffer.write(octal(0, 8), 116, 8, 'ascii');
  buffer.write(octal(size, 12), 124, 12, 'ascii');
  buffer.write(octal(Math.floor(Date.now() / 1000), 12), 136, 12, 'ascii');
  buffer.fill(0x20, 148, 156);
  buffer.write(type, 156, 1, 'ascii');
  buffer.write('ustar\0', 257, 6, 'ascii');
  buffer.write('00', 263, 2, 'ascii');
  if (prefix) buffer.write(prefix, 345, 155, 'utf8');
  let checksum = 0;
  for (const byte of buffer) checksum += byte;
  buffer.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return buffer;
}

function createTar(entries) {
  const chunks = [];
  for (const entry of entries) {
    const data = entry.data || Buffer.alloc(0);
    chunks.push(header(entry.name, data.length, entry.mode || 0o644, entry.type || '0'));
    if (data.length > 0) {
      chunks.push(data);
      const padding = (512 - (data.length % 512)) % 512;
      if (padding > 0) chunks.push(Buffer.alloc(padding));
    }
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

function tarGz(entries) {
  return zlib.gzipSync(createTar(entries), { level: 9 });
}

function arArchive(members) {
  const chunks = [Buffer.from('!<arch>\n', 'ascii')];
  for (const member of members) {
    const name = member.name.padEnd(16, ' ');
    const meta =
      `${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`.padEnd(12, ' ') +
      '0'.padEnd(6, ' ') +
      '0'.padEnd(6, ' ') +
      '100644'.padEnd(8, ' ') +
      String(member.data.length).padEnd(10, ' ') +
      '`\n';
    chunks.push(Buffer.from(name + meta, 'ascii'));
    chunks.push(member.data);
    if (member.data.length % 2 === 1) chunks.push(Buffer.from('\n', 'ascii'));
  }
  return Buffer.concat(chunks);
}

function addDirectory(entries, name) {
  const clean = name.replace(/\\/g, '/').replace(/\/$/, '');
  if (!clean) return;
  entries.push({ name: `${clean}/`, mode: 0o755, type: '5', data: Buffer.alloc(0) });
}

function addTree(entries, from, to) {
  addDirectory(entries, to);
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = `${to}/${entry.name}`;
    if (entry.isDirectory()) addTree(entries, source, target);
    else entries.push({ name: target, data: fs.readFileSync(source), mode: 0o755 });
  }
}

console.log('\n  LAN//DROP DEB BUILDER\n  ----------------------------------------\n');
fs.mkdirSync(output, { recursive: true });

const dataEntries = [];
addTree(dataEntries, path.join(root, 'linux-output', 'desktop', 'linux-unpacked'), 'opt/lan-drop');
addTree(
  dataEntries,
  path.join(root, 'linux-output', 'server', 'linux-unpacked'),
  'opt/lan-drop-server',
);
for (const directory of ['usr', 'usr/bin', 'usr/share', 'usr/share/applications', 'usr/share/icons', 'usr/share/icons/hicolor', 'usr/share/icons/hicolor/512x512', 'usr/share/icons/hicolor/512x512/apps']) {
  addDirectory(dataEntries, directory);
}
dataEntries.push({
  name: 'usr/bin/lan-drop',
  mode: 0o755,
  data: Buffer.from('#!/bin/sh\nexec /opt/lan-drop/lan-drop "$@"\n', 'utf8'),
});
dataEntries.push({
  name: 'usr/bin/lan-drop-server',
  mode: 0o755,
  data: Buffer.from('#!/bin/sh\nexec /opt/lan-drop-server/lan-drop-server "$@"\n', 'utf8'),
});
dataEntries.push({
  name: 'usr/share/applications/lan-drop.desktop',
  mode: 0o644,
  data: Buffer.from(
    '[Desktop Entry]\nName=LAN//DROP\nComment=Local file sharing over WiFi\nExec=/usr/bin/lan-drop\nIcon=lan-drop\nType=Application\nCategories=Utility;Network;\n',
    'utf8',
  ),
});
dataEntries.push({
  name: 'usr/share/icons/hicolor/512x512/apps/lan-drop.png',
  mode: 0o644,
  data: fs.readFileSync(path.join(root, 'public', 'icons', 'icon-512.png')),
});

const control = Buffer.from(
  [
    'Package: lan-drop',
    `Version: ${version}`,
    'Section: utils',
    'Priority: optional',
    'Architecture: amd64',
    'Maintainer: LAN//DROP <zenvalt@users.noreply.github.com>',
    'Homepage: https://landrop-app.netlify.app',
    'Description: Local file sharing over your WiFi',
    ' LAN//DROP shares files between devices on the same WiFi with no cloud',
    ' and no accounts. Includes the desktop app and a server controller.',
    '',
  ].join('\n'),
  'utf8',
);

fs.writeFileSync(
  debFile,
  arArchive([
    { name: 'debian-binary', data: Buffer.from('2.0\n', 'ascii') },
    { name: 'control.tar.gz', data: tarGz([{ name: './', mode: 0o755, type: '5' }, { name: './control', data: control }]) },
    { name: 'data.tar.gz', data: tarGz(dataEntries) },
  ]),
);

console.log(`  ${debFile}`);
console.log(`  ${Math.round(fs.statSync(debFile).size / 1024 / 1024)} MB\n`);
