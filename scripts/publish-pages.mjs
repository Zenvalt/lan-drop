/** Publishes apt-repo/ to the gh-pages branch and enables GitHub Pages. */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'apt-repo');
const owner = 'Zenvalt';
const repo = 'lan-drop';
const branch = 'gh-pages';

const gh = 'C:\\Program Files\\GitHub CLI\\gh.exe';
const token = execFileSync(gh, ['auth', 'token'], { encoding: 'utf8' }).trim();
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
};
const api = `https://api.github.com/repos/${owner}/${repo}`;

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers } });
  const body = await response.text();
  let data = null;
  try {
    data = JSON.parse(body);
  } catch {
    data = body;
  }
  if (!response.ok && response.status !== 422 && response.status !== 409 && response.status !== 404) {
    throw new Error(`${response.status} ${url}: ${body.slice(0, 400)}`);
  }
  return { status: response.status, data };
}

const master = await request(`${api}/commits/master`);
const sha = master.data.sha;
console.log(`  master: ${sha}`);

const ref = await request(`${api}/git/refs`, {
  method: 'POST',
  body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
});
console.log(`  branch ${branch}: ${ref.status === 201 ? 'created' : 'already exists'}`);

function listFiles(directory, prefix = '') {
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    const relative = `${prefix}${entry.name}`;
    if (entry.isDirectory()) result.push(...listFiles(full, `${relative}/`));
    else result.push([relative, full]);
  }
  return result;
}

for (const [relative, full] of listFiles(sourceDir)) {
  const existing = await request(`${api}/contents/${relative}?ref=${branch}`);
  const payload = {
    message: `Add ${relative}`,
    content: fs.readFileSync(full).toString('base64'),
    branch,
  };
  if (existing.status === 200) payload.sha = existing.data.sha;
  const result = await request(`${api}/contents/${relative}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  console.log(`  ${relative}: ${result.status}`);
}

const pages = await request(`${api}/pages`, {
  method: 'POST',
  body: JSON.stringify({ source: { branch, path: '/' } }),
});
console.log(`  Pages: ${pages.status} ${pages.data?.html_url || ''}`);
console.log(`  URL: https://${owner.toLowerCase()}.github.io/${repo}/`);
