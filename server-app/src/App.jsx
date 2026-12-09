import { useCallback, useEffect, useState } from 'react';

const api = typeof window !== 'undefined' ? window.desktopAPI : null;

function initialTheme() {
  try {
    return localStorage.getItem('landrop-theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export default function App() {
  const [status, setStatus] = useState({
    running: false,
    owned: false,
    starting: false,
    port: 3000,
    addresses: [],
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState('');
  const [theme, setTheme] = useState(initialTheme);

  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      setStatus(await api.getStatus());
    } catch (error) {
      setMessage(error?.message || 'Could not read server state.');
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('landrop-theme', theme);
    } catch {
      // Ignore.
    }
  }, [theme]);

  const startServer = async () => {
    if (!api) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await api.startServer();
      setMessage(result.message || '');
      await refresh();
    } catch (error) {
      setMessage(error?.message || 'Could not start the server.');
    } finally {
      setBusy(false);
    }
  };

  const stopServer = async () => {
    if (!api) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await api.stopServer();
      setMessage(result.message || '');
      await refresh();
    } catch (error) {
      setMessage(error?.message || 'Could not stop the server.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text) => {
    if (!api) return;
    await api.copyText(text);
    setCopied(text);
    window.setTimeout(() => setCopied(''), 1600);
  };

  const localUrl = `http://localhost:${status.port}`;
  const lanUrls = status.addresses.map(
    (address) => `http://${address.address}:${status.port}`,
  );

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          LAN<span>//</span>DROP
          <em>SERVER</em>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
          aria-label="Toggle theme"
          title="Toggle theme"
        >
          {theme === 'dark' ? '☀' : '☾'}
        </button>
      </header>

      <main>
        <section className={`state ${status.running ? 'is-live' : ''}`}>
          <span className="state__dot" />
          <div>
            <span className="state__label">
              {status.starting ? 'STARTING' : status.running ? 'SERVER RUNNING' : 'SERVER STOPPED'}
            </span>
            <span className="state__sub">
              {status.running
                ? `PORT ${status.port} / ${status.owned ? 'STARTED BY THIS APP' : 'ALREADY RUNNING'}`
                : 'PRESS START TO SHARE FILES ON YOUR WIFI'}
            </span>
          </div>
        </section>

        <button
          type="button"
          className={`primary ${status.running ? 'primary--stop' : ''}`}
          onClick={status.running && status.owned ? stopServer : startServer}
          disabled={busy || (status.running && !status.owned) || !api}
        >
          {busy
            ? 'WORKING…'
            : status.running
              ? status.owned
                ? 'STOP SERVER'
                : 'SERVER ALREADY RUNNING'
              : 'START SERVER'}
        </button>

        {message && <p className="message">{message}</p>}
        {!api && <p className="message">Run this as the .exe to control the server.</p>}

        <section className="addresses">
          <div className=" addresses__head">
            <span>SHARE THIS ADDRESS</span>
            <span>{status.running ? 'LIVE' : 'OFFLINE'}</span>
          </div>

          <div className="address">
            <span className="address__tag">LOCAL PC</span>
            <code>{localUrl}</code>
            <button type="button" onClick={() => copy(localUrl)}>
              {copied === localUrl ? 'COPIED' : 'COPY'}
            </button>
          </div>

          {lanUrls.length === 0 && (
            <p className="empty">NO WIFI ADDRESS FOUND — CHECK YOUR CONNECTION.</p>
          )}

          {lanUrls.map((url) => (
            <div className="address address--wifi" key={url}>
              <span className="address__tag">WIFI</span>
              <code>{url}</code>
              <button type="button" onClick={() => copy(url)}>
                {copied === url ? 'COPIED' : 'COPY'}
              </button>
            </div>
          ))}
        </section>

        <p className="hint">
          Open a WiFi address on any phone or laptop on the same network. Everyone
          shares one file space — no codes or accounts. Files auto-delete after 12 hours.
        </p>
      </main>

      <footer>LAN//DROP / LOCAL FILE SHARE / NO CLOUD</footer>
    </div>
  );
}
