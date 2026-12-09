import { useEffect, useState } from 'react';
import { cleanName } from '../lib/api.js';

export default function SettingsDialog({ open, config, onClose, onRename, onServerUrl }) {
  const [name, setName] = useState('');
  const [serverUrl, setServerUrl] = useState('');

  useEffect(() => {
    if (!open || !config) return;
    setName(config.name || 'DESKTOP');
    setServerUrl(config.serverUrl || 'http://127.0.0.1:3000');
  }, [open, config]);

  if (!open) return null;

  const save = () => {
    const clean = cleanName(name);
    if (clean && clean !== config.name) onRename(clean);
    const nextUrl = serverUrl.trim().replace(/\/+$/, '');
    if (nextUrl && nextUrl !== (config.serverUrl || '')) onServerUrl(nextUrl);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="panel__head">
          <h2 id="settings-title">SETTINGS</h2>
          <button type="button" className="modal__close" onClick={onClose} aria-label="Close">
            X
          </button>
        </div>

        <label className="field">
          <span className="micro">THIS DEVICE</span>
          <input
            value={name}
            maxLength={16}
            onChange={(event) => setName(event.target.value)}
            placeholder="DESKTOP"
          />
        </label>

        <label className="field">
          <span className="micro">LAN//DROP SERVER</span>
          <input
            value={serverUrl}
            onChange={(event) => setServerUrl(event.target.value)}
            placeholder="http://127.0.0.1:3000"
          />
          <small>Use the PC address if the server runs on another computer.</small>
        </label>

        <div className="modal__actions">
          <button type="button" className="btn btn--tiny" onClick={onClose}>
            CANCEL
          </button>
          <button type="button" className="btn btn--tiny btn--accent" onClick={save}>
            SAVE
          </button>
        </div>
      </div>
    </div>
  );
}
