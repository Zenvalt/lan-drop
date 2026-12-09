import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../lib/api.js';
import { formatBytes, mimeFromName, shorten } from '../lib/format.js';

const DEFAULT_LIMITS = {
  maxFileBytes: 2 * 1024 * 1024 * 1024,
  fileTtlMs: 12 * 60 * 60 * 1000,
};

export function useLanDrop() {
  const [config, setConfig] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [info, setInfo] = useState(null);
  const [files, setFiles] = useState([]);
  const [peers, setPeers] = useState([]);
  const [devices, setDevices] = useState([]);
  const [pending, setPending] = useState([]);
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const [flashId, setFlashId] = useState(null);
  const [toast, setToast] = useState(null);
  const [picking, setPicking] = useState(false);
  const [queueTick, setQueueTick] = useState(0);

  const configRef = useRef(config);
  const pendingRef = useRef(pending);
  const limitsRef = useRef(limits);
  const busyRef = useRef(false);

  useEffect(() => {
    configRef.current = config;
  }, [config]);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  useEffect(() => {
    limitsRef.current = limits;
  }, [limits]);

  const showToast = useCallback((message, duration = 2800) => {
    setToast({ message, key: `${Date.now()}-${Math.random()}`, duration });
  }, []);

  const addFile = useCallback((file) => {
    if (!file || !file.id) return;
    setFiles((prev) => {
      if (prev.some((item) => item.id === file.id)) return prev;
      return [file, ...prev].sort((a, b) => b.at - a.at);
    });
  }, []);

  /* ---------------------------------------------------------------- events */

  const handleEvent = useCallback(
    ({ type, data }) => {
      switch (type) {
        case 'init': {
          setFiles(Array.isArray(data?.files) ? data.files : []);
          setPeers(Array.isArray(data?.peers) ? data.peers : []);
          setDevices(Array.isArray(data?.devices) ? data.devices : []);
          if (Number.isFinite(data?.limits?.maxFileBytes)) {
            setLimits((old) => ({ ...old, maxFileBytes: data.limits.maxFileBytes }));
          }
          if (Number.isFinite(data?.limits?.fileTtlMs)) {
            setLimits((old) => ({ ...old, fileTtlMs: data.limits.fileTtlMs }));
          }
          setStatus('live');
          break;
        }
        case 'peers':
          if (Array.isArray(data?.peers)) setPeers(data.peers);
          break;
        case 'devices':
          if (Array.isArray(data?.devices)) setDevices(data.devices);
          break;
        case 'file:add': {
          if (!data?.id) return;
          if (data.uploadId) {
            setPending((prev) => prev.filter((item) => item.id !== data.uploadId));
          }
          setFlashId(data.id);
          addFile(data);
          if (data.ownerId && data.ownerId !== configRef.current?.id) {
            showToast(`INCOMING / ${shorten(data.name, 38)}`);
          }
          break;
        }
        case 'file:remove':
          if (data?.id) setFiles((prev) => prev.filter((item) => item.id !== data.id));
          break;
        case 'files:cleared':
          setFiles([]);
          if (!data || data.by !== configRef.current?.id) {
            showToast('ALL FILES PURGED BY ANOTHER DEVICE');
          }
          break;
        case 'offer:incoming':
          showToast(`INCOMING OFFER / ${shorten(data?.name || 'FILE', 30)}`, 4200);
          break;
        default:
          break;
      }
    },
    [addFile, showToast],
  );

  useEffect(() => {
    let cancelled = false;
    api.getConfig().then((cfg) => {
      if (!cancelled) setConfig(cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!config) return undefined;
    let stopped = false;

    api.registerDevice(config).catch(() => {});
    api
      .getInfo()
      .then((data) => {
        if (stopped || !data) return;
        setInfo(data);
        setLimits((old) => ({
          maxFileBytes: Number.isFinite(data.maxFileBytes)
            ? data.maxFileBytes
            : old.maxFileBytes,
          fileTtlMs: Number.isFinite(data.fileTtlMs) ? data.fileTtlMs : old.fileTtlMs,
        }));
      })
      .catch(() => {});

    const unsubscribe = api.subscribeEvents(config, handleEvent, setStatus);
    return () => {
      stopped = true;
      unsubscribe();
    };
  }, [config, handleEvent]);

  /* --------------------------------------------------------------- uploads */

  const finishUpload = useCallback(
    (id, file) => {
      setPending((prev) => prev.filter((item) => item.id !== id));
      addFile(file);
      busyRef.current = false;
      setQueueTick((value) => value + 1);
    },
    [addFile],
  );

  const failUpload = useCallback(
    (id, message) => {
      setPending((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, status: 'failed', error: message || 'Upload failed.', progress: 0 }
            : item,
        ),
      );
      busyRef.current = false;
      setQueueTick((value) => value + 1);
      showToast(`UPLOAD FAILED / ${shorten(message || 'UNKNOWN ERROR', 30)}`, 4200);
      window.setTimeout(() => {
        setPending((prev) => prev.filter((item) => item.id !== id));
      }, 6000);
    },
    [showToast],
  );

  useEffect(
    () =>
      api.subscribeUploads(
        ({ id, loaded, total }) => {
          setPending((prev) =>
            prev.map((item) =>
              item.id === id
                ? {
                    ...item,
                    size: total || item.size,
                    progress: total ? Math.min(1, loaded / total) : item.progress,
                  }
                : item,
            ),
          );
        },
        ({ id, file }) => finishUpload(id, file),
        ({ id, error }) => failUpload(id, error),
      ),
    [finishUpload, failUpload],
  );

  const launchUpload = useCallback(
    async (item) => {
      try {
        const file = await api.uploadItem(item, configRef.current, (ratio) => {
          setPending((prev) =>
            prev.map((candidate) =>
              candidate.id === item.id ? { ...candidate, progress: ratio } : candidate,
            ),
          );
        });
        // Desktop uploads finish through the IPC "upload done" event instead.
        if (!api.isDesktop) finishUpload(item.id, file);
      } catch (error) {
        failUpload(item.id, error?.message);
      }
    },
    [finishUpload, failUpload],
  );

  useEffect(() => {
    if (busyRef.current) return;
    const next = pending.find((item) => item.status === 'queued');
    if (!next) return;
    busyRef.current = true;
    setPending((prev) =>
      prev.map((item) => (item.id === next.id ? { ...item, status: 'uploading' } : item)),
    );
    launchUpload(next);
  }, [pending, queueTick, launchUpload]);

  const enqueue = useCallback(
    (items) => {
      const max = limitsRef.current.maxFileBytes;
      const additions = [];

      for (const source of items) {
        if (!source) continue;
        if (Number.isFinite(source.size) && source.size > max) {
          showToast(
            `${formatBytes(source.size)} IS TOO BIG / LIMIT ${formatBytes(max)}`,
            4200,
          );
          continue;
        }
        if (pendingRef.current.length + additions.length >= 50) {
          showToast('UPLOAD QUEUE IS FULL / WAIT FOR IT TO FINISH');
          break;
        }
        additions.push({
          id: api.makeId(),
          name: source.name,
          size: Number.isFinite(source.size) ? source.size : 0,
          type: source.type || mimeFromName(source.name),
          path: source.path,
          file: source.file,
          progress: 0,
          status: 'queued',
        });
      }

      if (additions.length > 0) setPending((prev) => [...prev, ...additions]);
    },
    [showToast],
  );

  const pickFiles = useCallback(
    async (kind = 'files') => {
      setPicking(true);
      try {
        const result = await api.openFilePicker(kind);
        const sources = result.paths || result.files || [];
        const items = sources.map((source) => {
          if (typeof source === 'string') {
            const name = source.split(/[\\/]/).pop() || 'file';
            return { name, size: 0, type: mimeFromName(name), path: source };
          }
          return {
            name: source.name,
            size: source.size,
            type: source.type || mimeFromName(source.name),
            file: source,
          };
        });
        enqueue(items);
      } catch (error) {
        showToast(error?.message || 'COULD NOT OPEN FILE PICKER');
      } finally {
        setPicking(false);
      }
    },
    [enqueue, showToast],
  );

  const handleDrop = useCallback(
    (fileList) => {
      const sources = Array.from(fileList || []).map((file) => {
        const nativePath = api.isDesktop ? file.path : null;
        if (nativePath) {
          return {
            name: nativePath.split(/[\\/]/).pop() || file.name,
            size: file.size,
            type: file.type || mimeFromName(file.name),
            path: nativePath,
          };
        }
        if (file.size > 200 * 1024 * 1024) {
          showToast(`${file.name} IS TOO BIG TO DRAG / USE BROWSE`, 4200);
          return null;
        }
        return {
          name: file.name,
          size: file.size,
          type: file.type || mimeFromName(file.name),
          file,
        };
      });
      enqueue(sources.filter(Boolean));
    },
    [enqueue, showToast],
  );

  /* --------------------------------------------------------------- actions */

  const purgeAll = useCallback(async () => {
    try {
      await api.purge(configRef.current?.id);
      setFiles([]);
      showToast('ALL FILES PURGED');
    } catch (error) {
      showToast((error?.message || 'PURGE FAILED').toUpperCase());
    }
  }, [showToast]);

  const renameDevice = useCallback(
    async (name) => {
      const next = await api.setConfig({ name });
      setConfig(next);
      showToast(`DEVICE RENAMED / ${next.name}`);
    },
    [showToast],
  );

  const setServerUrl = useCallback(
    async (url) => {
      const next = await api.setConfig({ serverUrl: url });
      setConfig(next);
      showToast('SERVER ADDRESS UPDATED');
    },
    [showToast],
  );

  return {
    config,
    status,
    info,
    files,
    peers,
    devices,
    pending,
    limits,
    flashId,
    toast,
    picking,
    showToast,
    pickFiles,
    handleDrop,
    purgeAll,
    renameDevice,
    setServerUrl,
  };
}
