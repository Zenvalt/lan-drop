import { useRef, useState } from 'react';
import { formatBytes } from '../lib/format.js';

export default function DropPanel({ pending, maxFileBytes, picking, onPick, onDrop }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  const handleEnter = (event) => {
    event.preventDefault();
    event.stopPropagation();
    depth.current += 1;
    setOver(true);
  };

  const handleLeave = (event) => {
    event.preventDefault();
    event.stopPropagation();
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    depth.current = 0;
    setOver(false);
    if (event.dataTransfer?.files?.length) onDrop(event.dataTransfer.files);
  };

  const active = pending.filter((item) => item.status !== 'failed').length;

  return (
    <section className="panel drop" aria-labelledby="drop-title">
      <div className="panel__head">
        <h2 id="drop-title">DROP ZONE</h2>
        <span className="panel__index">02</span>
      </div>

      <button
        type="button"
        className={`dropzone${over ? ' is-over' : ''}`}
        onClick={() => onPick('files')}
        onDragEnter={handleEnter}
        onDragOver={handleEnter}
        onDragLeave={handleLeave}
        onDragEnd={handleLeave}
        onDrop={handleDrop}
      >
        <span className="dropzone__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path
              d="M12 3v11m0 0 4.5-4.5M12 14 7.5 9.5M4 20h16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="square"
            />
          </svg>
        </span>
        <span className="dropzone__title">{over ? 'RELEASE TO SEND' : 'DROP FILES HERE'}</span>
        <span className="dropzone__sub">OR CLICK TO BROWSE</span>
      </button>

      <div className="drop-actions">
        <button
          type="button"
          className="btn btn--tiny"
          onClick={() => onPick('files')}
          disabled={picking}
        >
          BROWSE FILES
        </button>
        <button
          type="button"
          className="btn btn--tiny"
          onClick={() => onPick('folder')}
          disabled={picking}
        >
          BROWSE FOLDER
        </button>
      </div>

      <div className="drop__meta">
        <span>LOCAL ONLY / {formatBytes(maxFileBytes)} MAX</span>
        <span>{active ? `${active} IN QUEUE` : picking ? 'OPENING…' : 'READY'}</span>
      </div>
    </section>
  );
}
