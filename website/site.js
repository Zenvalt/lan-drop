// GitHub repository for LAN//DROP.
const GITHUB_URL = 'https://github.com/Zenvalt/lan-drop';

const githubLink = document.getElementById('github-link');
if (githubLink) githubLink.href = GITHUB_URL;

const year = document.getElementById('year');
if (year) year.textContent = String(new Date().getFullYear());

const toggle = document.getElementById('theme-toggle');
const label = document.getElementById('theme-label');

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

if (toggle) {
  label.textContent = currentTheme() === 'dark' ? 'LIGHT' : 'DARK';
  toggle.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    label.textContent = next === 'dark' ? 'LIGHT' : 'DARK';
    try {
      localStorage.setItem('landrop-theme', next);
    } catch {
      // Ignore storage failures.
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#071008' : '#e7ffdc');
  });
}
