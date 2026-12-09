import { useEffect, useState } from 'react';

const STATUS_LABEL = {
  live: 'LIVE',
  offline: 'OFFLINE',
  connecting: 'CONNECTING',
};

function initialTheme() {
  try {
    return localStorage.getItem('landrop-theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export default function Header({ status, onOpenSettings }) {
  const [theme, setTheme] = useState(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('landrop-theme', theme);
    } catch {
      // Ignore storage failures.
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#071008' : '#e7ffdc');
  }, [theme]);

  return (
    <header className="top">
      <div className="brand" aria-label="LAN DROP">
        LAN<span className="brand__slash">//</span>DROP
        <span className="desktop-badge">DESKTOP</span>
      </div>
      <div className="top__right">
        <div className="status" data-state={status} aria-live="polite">
          <span className="status__dot" aria-hidden="true" />
          <span className="status__text">{STATUS_LABEL[status] || 'CONNECTING'}</span>
        </div>
        <button
          className="btn btn--ghost theme-toggle"
          type="button"
          onClick={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          {theme === 'dark' ? (
            <svg className="icon icon--sun" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="3" fill="currentColor" />
              <path
                d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.4 1.4M11.55 11.55l1.4 1.4M3.05 12.95l1.4-1.4M11.55 4.45l1.4-1.4"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
          ) : (
            <svg className="icon icon--moon" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M12.8 9.6A5.6 5.6 0 0 1 6.4 3.2 5.7 5.7 0 1 0 12.8 9.6Z"
                fill="currentColor"
                stroke="currentColor"
                strokeLinejoin="miter"
              />
            </svg>
          )}
          <span>{theme === 'dark' ? 'LIGHT' : 'DARK'}</span>
        </button>
        <button
          className="btn btn--ghost settings-toggle"
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          title="Settings"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path
              d="M6.6 1.5h2.8l.4 1.8 1.4.6 1.6-.9 2 2-.9 1.6.6 1.4 1.8.4v2.8l-1.8.4-.6 1.4.9 1.6-2 2-1.6-.9-1.4.6-.4 1.8H6.6l-.4-1.8-1.4-.6-1.6.9-2-2 .9-1.6-.6-1.4-1.8-.4V8.4l1.8-.4.6-1.4-.9-1.6 2-2 1.6.9 1.4-.6.4-1.8Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </header>
  );
}
