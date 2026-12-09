/**
 * Builds the LAN//DROP Windows installer (NSIS .exe).
 *
 * 1. Builds the React app with Vite.
 * 2. Stages a clean Electron app (no Capacitor/Android dependencies).
 * 3. Bundles a portable node.exe so the server runs on PCs without Node.js.
 * 4. Runs electron-builder to produce installer-output/LAN-DROP-Setup-x.x.x.exe.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'installer-app');
const output = path.join(root, 'installer-output');
const electronVersion = requireVersion('electron');

function requireVersion(name) {
  return JSON.parse(
    fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'),
  ).version;
}

function run(command, args, cwd, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with code ${result.status}`);
  }
}

function findNode() {
  const candidates = [
    path.join(process.env.ProgramFiles || '', 'nodejs', 'node.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'nodejs', 'node.exe'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  const found = spawnSync(
    process.platform === 'win32' ? 'where.exe' : 'which',
    ['node'],
    { encoding: 'utf8', shell: process.platform === 'win32' },
  );
  const first = (found.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && fs.existsSync(line));
  if (first) return first;
  throw new Error('node.exe was not found. Install Node.js and try again.');
}

function copyDirectory(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDirectory(source, target);
    else fs.copyFileSync(source, target);
  }
}

console.log('\n  LAN//DROP SETUP BUILDER');
  console.log('  ----------------------------------------\n');

console.log('  [1/4] Building React app...');
run('npm.cmd', ['run', 'react:build'], root);

console.log('  [2/4] Staging Electron app...');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

copyDirectory(path.join(root, 'react-app', 'dist'), path.join(stage, 'dist'));
copyDirectory(path.join(root, 'react-app', 'electron'), path.join(stage, 'electron'));
fs.copyFileSync(path.join(root, 'server.js'), path.join(stage, 'server.js'));
fs.copyFileSync(
  path.join(root, 'react-app', 'assets', 'icon.ico'),
  path.join(stage, 'icon.ico'),
);
fs.copyFileSync(
  path.join(root, 'installer', 'installer.nsh'),
  path.join(stage, 'installer.nsh'),
);

const runtimeDir = path.join(stage, 'runtime');
fs.mkdirSync(runtimeDir, { recursive: true });
fs.copyFileSync(findNode(), path.join(runtimeDir, 'node.exe'));

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const stagedPackage = {
  name: 'lan-drop-desktop',
  version,
  description: 'LAN//DROP - local file sharing over your WiFi',
  author: 'LAN//DROP',
  license: 'MIT',
  private: true,
  main: 'electron/main.cjs',
  devDependencies: { electron: electronVersion },
  build: {
    appId: 'com.lan-drop.desktop',
    productName: 'LAN DROP',
    asar: false,
    files: ['electron/**/*', 'dist/**/*', 'server.js', 'icon.ico', 'package.json'],
    extraResources: [{ from: 'runtime/node.exe', to: 'node.exe' }],
    win: {
      icon: 'icon.ico',
      target: [{ target: 'nsis', arch: ['x64'] }],
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      include: 'installer.nsh',
      artifactName: 'LAN-DROP-Setup-${version}.exe',
    },
    directories: { output: '../installer-output' },
  },
};
fs.writeFileSync(
  path.join(stage, 'package.json'),
  `${JSON.stringify(stagedPackage, null, 2)}\n`,
);

console.log('  [3/4] Building NSIS installer (this can take a few minutes)...');
const builder = path.join(root, 'node_modules', '.bin', 'electron-builder.cmd');
run(builder, ['--win'], stage, {
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES: 'true',
});

console.log('  [4/4] Installer written to:');
const files = fs.existsSync(output)
  ? fs.readdirSync(output).filter((file) => file.endsWith('.exe'))
  : [];
for (const file of files) {
  console.log(`        ${path.join(output, file)}`);
}
console.log('');
