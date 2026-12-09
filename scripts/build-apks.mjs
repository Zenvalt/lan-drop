/**
 * Builds both Android APKs:
 *   apk-output/LAN-DROP.apk          - file sharing app (mobile.html)
 *   apk-output/LAN-DROP-Server.apk   - server status / address app
 *
 * Requires JDK 17 and Android SDK platform 34 + build-tools 34.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'apk-output');
const sdk = process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');

function findJava() {
  if (process.env.JAVA_HOME && fs.existsSync(process.env.JAVA_HOME)) return process.env.JAVA_HOME;
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  for (const entry of fs.readdirSync(programFiles, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^(Eclipse Adoptium|Java|Microsoft)/i.test(entry.name)) continue;
    const parent = path.join(programFiles, entry.name);
    for (const child of fs.readdirSync(parent, { withFileTypes: true })) {
      if (child.isDirectory() && /jdk[-_]?17/i.test(child.name)) return path.join(parent, child.name);
    }
  }
  const result = spawnSync('where.exe', ['java'], { encoding: 'utf8', shell: true });
  const found = (result.stdout || '').split(/\r?\n/).find((line) => line.trim());
  if (found) return path.dirname(path.dirname(found.trim()));
  throw new Error('JDK 17 not found. Install Eclipse Temurin JDK 17.');
}

const env = {
  ...process.env,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  JAVA_HOME: findJava(),
};

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})`);
}

function copyApk(name) {
  fs.mkdirSync(outDir, { recursive: true });
  const source = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  const target = path.join(outDir, name);
  fs.copyFileSync(source, target);
  console.log(`  -> ${target} (${Math.round(fs.statSync(target).size / 1024)} KB)`);
}

console.log('\n  LAN//DROP APK BUILDER\n  ----------------------------------------\n');
console.log(`  SDK: ${sdk}`);
console.log(`  JAVA: ${env.JAVA_HOME}\n`);

console.log('  [1/4] Building React UI for the Server APK...');
const vite = path.join(root, 'node_modules', '.bin', 'vite.cmd');
run(vite, ['build', '--config', 'vite.server-mobile.config.mjs']);

const gradlew = path.join(root, 'android', 'gradlew.bat');
const cap = path.join(root, 'node_modules', '.bin', 'cap.cmd');
const configFile = path.join(root, 'capacitor.config.json');
const buildGradle = path.join(root, 'android', 'app', 'build.gradle');
const stringsFile = path.join(
  root,
  'android',
  'app',
  'src',
  'main',
  'res',
  'values',
  'strings.xml',
);

// Always start from the known mobile config, even if an earlier build stopped
// halfway through and left the server config in place.
const MOBILE_CONFIG = `${JSON.stringify(
  {
    appId: 'com.landrop.mobile',
    appName: 'LAN DROP',
    webDir: 'public',
    server: { url: 'http://192.168.1.3:3000/mobile.html', androidScheme: 'http' },
    android: { allowMixedContent: true },
  },
  null,
  2,
)}\n`;
const originalConfig = MOBILE_CONFIG;
const originalGradle = fs.readFileSync(buildGradle, 'utf8');
const originalStrings = fs.readFileSync(stringsFile, 'utf8');

try {
  console.log('  [2/4] Building LAN DROP (file sharing) APK...');
  fs.writeFileSync(configFile, originalConfig);
  run(cap, ['sync', 'android']);
  run(gradlew, ['-p', 'android', 'clean', 'assembleDebug']);
  copyApk('LAN-DROP.apk');

  console.log('  [3/4] Building LAN DROP Server APK...');
  fs.copyFileSync(path.join(root, 'capacitor.server.json'), configFile);
  run(cap, ['sync', 'android']);
  // cap sync rewrites applicationId from the config, so patch native files
  // only after syncing.
  fs.writeFileSync(
    buildGradle,
    originalGradle.replace(
      'applicationId "com.landrop.mobile"',
      'applicationId "com.landrop.server"',
    ),
  );
  fs.writeFileSync(
    stringsFile,
    originalStrings.replace(
      '<string name="app_name">LAN DROP</string>',
      '<string name="app_name">LAN DROP Server</string>',
    ),
  );
  run(gradlew, ['-p', 'android', 'clean', 'assembleDebug']);
  copyApk('LAN-DROP-Server.apk');
} finally {
  fs.writeFileSync(configFile, originalConfig);
  fs.writeFileSync(buildGradle, originalGradle);
  fs.writeFileSync(stringsFile, originalStrings);
  run(cap, ['sync', 'android']);
}

console.log('  [4/4] Done.\n');
