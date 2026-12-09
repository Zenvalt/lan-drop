import { formatBytes, formatTime } from '../lib/format.js';
import { saveFile } from '../lib/api.js';

function Meta({ children }) {
  return <span className="file__meta-item">{children}</span>;
}

function FileRow({ file, index, isSelf, flash, onSave }) {
  return (
    <li className={`file${flash ? ' file--new' : ''}`}>
      <span className="file__index">{String(index).padStart(2, '0')}</span>
      <div className="file__body">
        <span className="file__name" title={file.name}>
          {file.name}
        </span>
        <div className="file__meta">
          <Meta>{formatBytes(file.size)}</Meta>
          <span className="meta-sep">/</span>
          <Meta>
            {file.ownerId === isSelf ? 'FROM YOU' : `FROM ${file.ownerLabel || 'DEVICE'}`}
          </Meta>
          <span className="meta-sep">/</span>
          <Meta>{formatTime(file.at)}</Meta>
        </div>
      </div>
      <button
        type="button"
        className="file__get"
        onClick={() => onSave(file)}
        aria-label={`Save ${file.name}`}
      >
        SAVE <span aria-hidden="true">↓</span>
      </button>
    </li>
  );
}

function PendingRow({ item }) {
  const percent = item.status === 'failed' ? 0 : Math.round(item.progress * 100);
  return (
    <li className={`file file--pending${item.status === 'failed' ? ' file--failed' : ''}`}>
      <span className="file__index">UP</span>
      <div className="file__body">
        <span className="file__name" title={item.name}>
          {item.name}
        </span>
        <div className="file__meta">
          <Meta>{item.size ? formatBytes(item.size) : 'READING FILE'}</Meta>
          <span className="meta-sep">/</span>
          <Meta>
            {item.status === 'failed'
              ? item.error || 'UPLOAD FAILED'
              : item.status === 'queued'
                ? 'QUEUED'
                : 'SENDING'}
          </Meta>
        </div>
        {item.status !== 'failed' && (
          <div
            className="progress"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={percent}
            aria-label={`Uploading ${item.name}`}
          >
            <span className="progress__fill" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
      <span className="file__pct">{item.status === 'failed' ? 'ERR' : `${percent}%`}</span>
    </li>
  );
}

export default function FilesPanel({
  files,
  pending,
  flashId,
  clientId,
  fileTtlMs,
  onPurge,
  showToast,
}) {
  const total = files.length + pending.length;
  const hours = Math.max(1, Math.round(fileTtlMs / 3600000));

  const handleSave = async (file) => {
    try {
      const result = await saveFile(file.id, file.name);
      if (result && result.filePath) showToast(`SAVED / ${file.name}`);
    } catch (error) {
      showToast((error?.message || 'SAVE FAILED').toUpperCase());
    }
  };

  const handlePurge = () => {
    if (files.length === 0) return;
    const ok = window.confirm('Purge every file for all devices? This cannot be undone.');
    if (ok) onPurge();
  };

  return (
    <section className="panel files" aria-labelledby="files-title">
      <div className="panel__head">
        <h2 id="files-title">FILES</h2>
        <div className="files__tools">
          <span className="files__count">{total} ITEM{total === 1 ? '' : 'S'}</span>
          <button
            type="button"
            className="btn btn--tiny btn--danger"
            onClick={handlePurge}
            disabled={files.length === 0}
          >
            PURGE
          </button>
          <span className="panel__index">03</span>
        </div>
      </div>

      {total === 0 && (
        <div className="empty">
          <span>NOTHING HERE YET.</span>
          <span className="empty__muted">DROP A FILE TO GET STARTED.</span>
        </div>
      )}

      <ul className="filelist" aria-label="Shared files">
        {pending.map((item) => (
          <PendingRow key={item.id} item={item} />
        ))}
        {files.map((file, index) => (
          <FileRow
            key={file.id}
            file={file}
            index={index + 1}
            isSelf={clientId}
            flash={file.id === flashId}
            onSave={handleSave}
          />
        ))}
      </ul>

      <p className="files__note">
        FILES AUTO-DELETE AFTER {hours} HOUR{hours === 1 ? '' : 'S'} OR WHEN YOU PURGE.
      </p>
    </section>
  );
}
