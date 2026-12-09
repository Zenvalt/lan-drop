import { useEffect, useMemo, useRef } from 'react';

function getJoinUrl(config, info) {
  if (info && Array.isArray(info.urls) && info.urls[0] && info.urls[0].url) {
    return String(info.urls[0].url).replace(/\/+$/, '');
  }
  if (config?.serverUrl) return String(config.serverUrl).replace(/\/+$/, '');
  return 'http://localhost:3000';
}

export default function ConnectPanel({ config, info, peers, status, onOpenSettings }) {
  const qrRef = useRef(null);
  const joinUrl = useMemo(() => getJoinUrl(config, info), [config, info]);

  useEffect(() => {
    if (!qrRef.current) return;
    const node = qrRef.current;
    if (typeof window.qrcode !== 'function') {
      node.innerHTML = '<span class="qr__placeholder">QR UNAVAILABLE</span>';
      return;
    }
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(joinUrl);
      qr.make();
      node.innerHTML = qr.createSvgTag({
        cellSize: 4,
        margin: 2,
        scalable: true,
        alt: 'Scan to open LAN//DROP on another device',
      });
    } catch {
      node.innerHTML = '<span class="qr__placeholder">QR FAILED</span>';
    }
  }, [joinUrl]);

  const host = useMemo(() => {
    try {
      return new URL(joinUrl).host;
    } catch {
      return joinUrl;
    }
  }, [joinUrl]);

  const ordered = useMemo(() => {
    const list = Array.isArray(peers) ? [...peers] : [];
    list.sort((a, b) => {
      if (a.id === config?.id) return -1;
      if (b.id === config?.id) return 1;
      return String(a.label).localeCompare(String(b.label));
    });
    return list;
  }, [peers, config?.id]);

  return (
    <section className="panel room" aria-labelledby="room-title">
      <div className="panel__head">
        <h2 id="room-title">CONNECT</h2>
        <span className="panel__index">01</span>
      </div>

      <div className="room__body">
        <div className="room__left">
          <span className="micro">SHARED WIFI SPACE</span>
          <div className="code code--message">
            NO CODE
            <br />
            NEEDED
          </div>
        </div>

        <figure className="qr">
          <div className="qr__code" ref={qrRef} />
          <figcaption>SCAN TO OPEN</figcaption>
        </figure>
      </div>

      <div className="room__url">
        <span>ADDRESS</span>
        <code title={joinUrl}>{host}</code>
      </div>

      <div className="room__foot">
        <div className="peers" aria-live="polite">
          {ordered.length === 0 ? (
            <span className="peers__none">
              {status === 'live' ? 'ONLY YOU HERE' : 'WAITING FOR CONNECTION'}
            </span>
          ) : (
            <>
              {ordered.slice(0, 4).map((peer) => {
                const isSelf = peer.id === config?.id;
                return (
                  <span key={peer.id} className={isSelf ? 'peer peer--self' : 'peer'}>
                    {isSelf ? `YOU / ${peer.label || config?.name}` : peer.label || 'DEVICE'}
                  </span>
                );
              })}
              {ordered.length > 4 && (
                <span className="peer">+{ordered.length - 4} MORE</span>
              )}
            </>
          )}
        </div>
      </div>

      <p className="room__hint">
        Open this address on any device on the same WiFi. Everyone shares one file
        space — no pairing or codes.
      </p>

      <button
        type="button"
        className="btn btn--tiny device-chip"
        onClick={onOpenSettings}
        title="Rename this device"
      >
        THIS PC / {config?.name || 'DESKTOP'} <span aria-hidden="true">✎</span>
      </button>
    </section>
  );
}
