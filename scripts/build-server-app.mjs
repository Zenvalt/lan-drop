/**
 * Builds a single portable LAN-DROP-Server.exe (no installer).
 * The exe contains the React UI, Electron, the Node server and a node.exe.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'server-app-build');
const output = path.join(root, 'server-app-output');
const electronVersion = JSON.parse(
  fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8'),
).version;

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
  const result = spawnSync('where.exe', ['node'], { encoding: 'utf8', shell: true });
  const found = (result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && fs.existsSync(line));
  if (found) return found;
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

console.log('\n  LAN//DROP SERVER EXE BUILDER');
  console.log('  ----------------------------------------\n');

console.log('  [1/4] Building React UI...');
run('npm.cmd', ['run', 'server:ui:build'], root);

console.log('  [2/4] Staging app...');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
copyDirectory(path.join(root, 'server-app', 'dist'), path.join(stage, 'dist'));
copyDirectory(path.join(root, 'server-app', 'electron'), path.join(stage, 'electron'));
fs.copyFileSync(path.join(root, 'server.js'), path.join(stage, 'server.js'));
fs.copyFileSync(path.join(root, 'react-app', 'assets', 'icon.ico'), path.join(stage, 'icon.ico'));
fs.mkdirSync(path.join(stage, 'runtime'), { recursive: true });
fs.copyFileSync(findNode(), path.join(stage, 'runtime', 'node.exe'));

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const stagedPackage = {
  name: 'lan-drop-server',
  version,
  description: 'LAN//DROP server controller',
  author: 'LAN//DROP',
  license: 'MIT',
  private: true,
  main: 'electron/main.cjs',
  devDependencies: { electron: electronVersion },
  build: {
    appId: 'com.lan-drop.server',
    productName: 'LAN DROP Server',
    artifactName: 'LAN-DROP-Server.exe',
    asar: false,
    files: ['electron/**/*', 'dist/**/*', 'server.js', 'package.json'],
    extraResources: [{ from: 'runtime/node.exe', to: 'node.exe' }],
    win: {
      icon: 'icon.ico',
      target: [{ target: 'portable', arch: ['x64'] }],
    },
    directories: { output: '../server-app-output' },
  },
};
fs.writeFileSync(
  path.join(stage, 'package.json'),
  `${JSON.stringify(stagedPackage, null, 2)}\n`,
);

console.log('  [3/4] Packaging portable exe...');
const builder = path.join(root, 'node_modules', '.bin', 'electron-builder.cmd');
run(builder, ['--win'], stage, {
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES: 'true',
});

console.log('  [4/4] Done:');
const files = fs.existsSync(output) ? fs.readdirSync(output) : [];
for (const file of files) console.log(`        ${path.join(output, file)}`);
console.log('');
