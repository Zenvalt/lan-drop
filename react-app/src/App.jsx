import { useEffect, useState } from 'react';
import Header from './components/Header.jsx';
import Ticker from './components/Ticker.jsx';
import ConnectPanel from './components/ConnectPanel.jsx';
import DropPanel from './components/DropPanel.jsx';
import FilesPanel from './components/FilesPanel.jsx';
import Toast from './components/Toast.jsx';
import SettingsDialog from './components/SettingsDialog.jsx';
import { useLanDrop } from './hooks/useLanDrop.js';

export default function App() {
  const drop = useLanDrop();
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Stop Electron from navigating away when a file is dropped outside the zone.
  useEffect(() => {
    const prevent = (event) => event.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  return (
    <>
      <Header status={drop.status} onOpenSettings={() => setSettingsOpen(true)} />
      <Ticker />

      <main>
        <section className="intro">
          <h1>
            DROP FILES.
            <br />
            <em>ACROSS YOUR WIFI.</em>
          </h1>
          <p>
            <span className="intro__tag">SAME WIFI / NO CLOUD / DESKTOP APP</span>
            Send anything to any device on your WiFi. No accounts, no room codes,
            no setup. Everyone sees every file.
          </p>
        </section>

        <div className="grid">
          <ConnectPanel
            config={drop.config}
            info={drop.info}
            peers={drop.peers}
            status={drop.status}
            onOpenSettings={() => setSettingsOpen(true)}
          />
          <DropPanel
            pending={drop.pending}
            maxFileBytes={drop.limits.maxFileBytes}
            picking={drop.picking}
            onPick={drop.pickFiles}
            onDrop={drop.handleDrop}
          />
        </div>

        <FilesPanel
          files={drop.files}
          pending={drop.pending}
          flashId={drop.flashId}
          clientId={drop.config?.id}
          fileTtlMs={drop.limits.fileTtlMs}
          onPurge={drop.purgeAll}
          showToast={drop.showToast}
        />
      </main>

      <footer>
        <span>LAN//DROP / LOCAL FILE SHARE</span>
        <span className="footer__mid">NO CLOUD / NO ACCOUNTS / JUST WIFI</span>
        <span>© {new Date().getFullYear()} YOUR NETWORK</span>
      </footer>

      <Toast toast={drop.toast} />
      <SettingsDialog
        open={settingsOpen}
        config={drop.config}
        onClose={() => setSettingsOpen(false)}
        onRename={drop.renameDevice}
        onServerUrl={drop.setServerUrl}
      />
    </>
  );
}
