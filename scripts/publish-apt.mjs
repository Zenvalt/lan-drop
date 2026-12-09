/**
 * Creates the signed APT repository files in apt-repo/.
 * The .deb itself lives in a GitHub Release; Packages points to it by URL so
 * the GitHub Pages site only hosts small metadata files.
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.join(root, 'apt-repo');
const debPath = path.join(root, 'apt-build', 'lan-drop_1.0.0_amd64.deb');
const debUrl =
  'https://github.com/Zenvalt/lan-drop/releases/download/v1.0.0/lan-drop_1.0.0_amd64.deb';
const gnupg = 'C:\\Program Files\\Git\\usr\\bin\\gpg.exe';
const gnupgHome = '/c/Users/amzgo/AppData/Roaming/lan-drop-apt-gpg';
const keyId = 'FD04A56608997295B19C42AF1E9CBBB4EEABD858';

function run(args, options = {}) {
  const result = spawnSync(gnupg, ['--homedir', gnupgHome, ...args], {
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`gpg ${args.join(' ')} failed (${result.status})`);
  }
  return result;
}

function hash(buffer, algorithm) {
  return crypto.createHash(algorithm).update(buffer).digest('hex');
}

if (!fs.existsSync(debPath)) throw new Error(`Missing ${debPath}`);

const deb = fs.readFileSync(debPath);
const size = deb.length;
const sha256 = hash(deb, 'sha256');
const md5 = hash(deb, 'md5');

fs.rmSync(repo, { recursive: true, force: true });
const binaryDir = path.join(repo, 'dists', 'stable', 'main', 'binary-amd64');
fs.mkdirSync(binaryDir, { recursive: true });

const packages = [
  'Package: lan-drop',
  'Version: 1.0.0',
  'Architecture: amd64',
  'Maintainer: LAN//DROP <zenvalt@users.noreply.github.com>',
  'Homepage: https://landrop-app.netlify.app',
  `Filename: ${debUrl}`,
  `Size: ${size}`,
  `MD5sum: ${md5}`,
  `SHA256: ${sha256}`,
  'Section: utils',
  'Priority: optional',
  'Description: Local file sharing over your WiFi',
  ' LAN//DROP shares files between devices on the same WiFi with no cloud',
  ' and no accounts. Includes the desktop app and a server controller.',
  '',
].join('\n');

const packagesBuffer = Buffer.from(packages, 'utf8');
const packagesGz = zlib.gzipSync(packagesBuffer, { level: 9 });
fs.writeFileSync(path.join(binaryDir, 'Packages'), packagesBuffer);
fs.writeFileSync(path.join(binaryDir, 'Packages.gz'), packagesGz);

const distDir = path.join(repo, 'dists', 'stable');
const entries = [
  ['main/binary-amd64/Packages', packagesBuffer],
  ['main/binary-amd64/Packages.gz', packagesGz],
];
const release = [
  'Origin: LAN//DROP',
  'Label: LAN//DROP',
  'Suite: stable',
  'Codename: stable',
  'Architectures: amd64',
  'Components: main',
  'Description: LAN//DROP APT repository',
  `Date: ${new Date().toUTCString()}`,
  'MD5Sum:',
  ...entries.map(([name, data]) => ` ${hash(data, 'md5')} ${String(data.length).padStart(16)} ${name}`),
  'SHA256:',
  ...entries.map(([name, data]) => ` ${hash(data, 'sha256')} ${String(data.length).padStart(16)} ${name}`),
  '',
].join('\n');

const releasePath = path.join(distDir, 'Release');
fs.writeFileSync(releasePath, release);
run(['--batch', '--yes', '--clearsign', '--output', path.join(distDir, 'InRelease'), releasePath]);
run([
  '--batch',
  '--yes',
  '--detach-sign',
  '--armor',
  '--output',
  path.join(distDir, 'Release.gpg'),
  releasePath,
]);

const armoredKey = run(['--armor', '--export', keyId], { capture: true }).stdout;
const binaryKey = run(['--export', keyId], { capture: true }).stdout;
fs.writeFileSync(path.join(repo, 'lan-drop-apt-key.asc'), armoredKey);
fs.writeFileSync(path.join(repo, 'lan-drop-apt-key.gpg'), binaryKey);
fs.writeFileSync(
  path.join(repo, 'setup.sh'),
  `#!/bin/sh
set -e
echo "Adding LAN//DROP APT repository..."
curl -fsSL https://zenvalt.github.io/lan-drop/lan-drop-apt-key.asc \\
  | sudo gpg --dearmor --yes -o /usr/share/keyrings/lan-drop.gpg
echo "deb [signed-by=/usr/share/keyrings/lan-drop.gpg arch=amd64] https://zenvalt.github.io/lan-drop/ stable main" \\
  | sudo tee /etc/apt/sources.list.d/lan-drop.list >/dev/null
sudo apt update
echo "Done. Now run: sudo apt install lan-drop"
`,
);
fs.writeFileSync(
  path.join(repo, 'index.html'),
  `<!doctype html><html><head><meta charset="utf-8"><title>LAN//DROP APT repository</title></head>
<body><h1>LAN//DROP APT repository</h1><pre>curl -fsSL https://zenvalt.github.io/lan-drop/setup.sh | sudo bash
sudo apt install lan-drop</pre></body></html>
`,
);

console.log(`  APT repo written to ${repo}`);
console.log(`  Deb: ${size} bytes, SHA256 ${sha256}`);
