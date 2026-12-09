import { useCallback, useEffect, useState } from 'react';

const DEFAULT_URL = 'http://192.168.1.3:3000';

function loadUrl() {
  try {
    return localStorage.getItem('server-url') || DEFAULT_URL;
  } catch {
    return DEFAULT_URL;
  }
}

export default function App() {
  const [serverUrl, setServerUrl] = useState(loadUrl);
  const [draft, setDraft] = useState(serverUrl);
  const [state, setState] = useState('checking');
  const [info, setInfo] = useState(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const base = serverUrl.replace(/\/+$/, '');

  const check = useCallback(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const response = await fetch(`${base}/api/info`, {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('offline');
      setInfo(await response.json());
      setState('online');
    } catch {
      setInfo(null);
      setState('offline');
    } finally {
      clearTimeout(timer);
    }
  }, [base]);

  useEffect(() => {
    check();
    const timer = setInterval(check, 5000);
    return () => clearInterval(timer);
  }, [check]);

  const save = () => {
    const next = draft.trim().replace(/\/+$/, '');
    if (!next) return;
    setServerUrl(next);
    try {
      localStorage.setItem('server-url', next);
    } catch {
      // Ignore.
    }
    setEditing(false);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(base);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable; the address is visible on screen.
    }
  };

  return (
    <div className="shell">
      <header>
        <div className="brand">
          LAN<span>//</span>DROP <em>SERVER</em>
        </div>
      </header>

      <main>
        <section className={`card state ${state}`}>
          <span className="dot" />
          <div>
            <strong>
              {state === 'checking' ? 'CHECKING…' : state === 'online' ? 'SERVER RUNNING' : 'SERVER OFFLINE'}
            </strong>
            <small>
              {state === 'online'
                ? `PORT ${info?.port || base.split(':').pop()} / REACHABLE`
                : 'START THE SERVER ON YOUR PC, THEN WAIT HERE'}
            </small>
          </div>
        </section>

        <section className="card address">
          <div className="card__head">
            <span>SERVER ADDRESS</span>
            <button type="button" onClick={() => setEditing((value) => !value)}>
              {editing ? 'DONE' : 'EDIT'}
            </button>
          </div>
          {editing ? (
            <div className="edit">
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="http://192.168.1.3:3000"
              />
              <button type="button" onClick={save}>SAVE</button>
            </div>
          ) : (
            <code>{base}</code>
          )}
        </section>

        <div className="actions">
          <button type="button" className="primary" onClick={copy}>
            {copied ? 'COPIED ✓' : 'COPY ADDRESS'}
          </button>
          <button
            type="button"
            className="primary primary--alt"
            onClick={() => {
              window.location.href = `${base}/mobile.html`;
            }}
          >
            OPEN LAN//DROP
          </button>
        </div>

        <p className="hint">
          This phone cannot start the PC server by itself. Start it with the LAN//DROP
          Server app on the computer, then this screen turns green automatically.
          Open LAN//DROP to send files from this phone.
        </p>
      </main>

      <footer>LAN//DROP / LOCAL FILE SHARE / NO CLOUD</footer>
    </div>
  );
}
