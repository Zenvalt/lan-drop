/** Builds unpacked Linux Electron apps used by the .deb package. */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = path.join(root, 'linux-build');
const output = path.join(root, 'linux-output');
const nodeBinary = path.join(
  process.env.TEMP || '',
  'opencode',
  'node-v22.14.0-linux-x64',
  'bin',
  'node',
);
const electronVersion = JSON.parse(
  fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8'),
).version;

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: true });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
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

const apps = [
  {
    key: 'desktop',
    productName: 'lan-drop',
    appId: 'com.lan-drop.desktop',
    dist: path.join(root, 'react-app', 'dist'),
    electron: path.join(root, 'react-app', 'electron'),
    main: 'electron/main.cjs',
  },
  {
    key: 'server',
    productName: 'lan-drop-server',
    appId: 'com.lan-drop.server',
    dist: path.join(root, 'server-app', 'dist'),
    electron: path.join(root, 'server-app', 'electron'),
    main: 'electron/main.cjs',
  },
];

if (!fs.existsSync(nodeBinary)) {
  throw new Error(`Linux node binary missing: ${nodeBinary}`);
}

console.log('\n  LAN//DROP LINUX BUILD\n  ----------------------------------------\n');
fs.rmSync(base, { recursive: true, force: true });
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const app of apps) {
  const stage = path.join(base, app.key);
  console.log(`  Building ${app.key}...`);
  copyDirectory(app.dist, path.join(stage, 'dist'));
  copyDirectory(app.electron, path.join(stage, 'electron'));
  fs.copyFileSync(path.join(root, 'server.js'), path.join(stage, 'server.js'));
  fs.copyFileSync(
    path.join(root, 'public', 'icons', 'icon-512.png'),
    path.join(stage, 'icon.png'),
  );
  fs.mkdirSync(path.join(stage, 'runtime'), { recursive: true });
  fs.copyFileSync(nodeBinary, path.join(stage, 'runtime', 'node'));

  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  fs.writeFileSync(
    path.join(stage, 'package.json'),
    `${JSON.stringify(
      {
        name: app.productName,
        version,
        description: 'LAN//DROP local file sharing',
        author: 'LAN//DROP',
        license: 'MIT',
        private: true,
        main: app.main,
        devDependencies: { electron: electronVersion },
        build: {
          appId: app.appId,
          productName: app.productName,
          asar: false,
          files: ['electron/**/*', 'dist/**/*', 'server.js', 'package.json'],
          extraResources: [{ from: 'runtime/node', to: 'node' }],
          linux: { target: ['dir'], icon: 'icon.png' },
          directories: { output: path.join(output, app.key) },
        },
      },
      null,
      2,
    )}\n`,
  );

  run(
    path.join(root, 'node_modules', '.bin', 'electron-builder.cmd'),
    ['--linux', '--dir'],
    stage,
  );
}

console.log('  Done.');
