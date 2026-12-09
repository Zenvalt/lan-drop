import { useEffect, useState } from 'react';

export default function Toast({ toast }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!toast) return undefined;
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), toast.duration || 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <div className={`toast${visible ? ' is-visible' : ''}`} role="status" aria-live="polite">
      {toast?.message || ''}
    </div>
  );
}
