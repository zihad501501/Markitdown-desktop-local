import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppState, HistoryEntry, JobUpdate, QueueItem, Settings } from './types';
import { plural } from './format';

export interface Notice {
  id: number;
  kind: 'success' | 'error';
  text: string;
}

const NOTICE_MS = 5000;
const OLD_KEYS = ['apiKey', 'openai_api_key', 'customPrompt', 'selectedModel'];
const isActive = (item: QueueItem) => item.status === 'queued' || item.status === 'running';

// Earlier versions kept the key unencrypted in the page's storage. Move it once, then erase it.
const importOldSettings = async (state: AppState): Promise<AppState> => {
  if (!OLD_KEYS.some((name) => localStorage.getItem(name) !== null)) return state;
  const moved = await window.electronAPI.importOldSettings({
    apiKey: localStorage.getItem('apiKey') || localStorage.getItem('openai_api_key'),
    customPrompt: localStorage.getItem('customPrompt'),
    selectedModel: localStorage.getItem('selectedModel'),
  });
  OLD_KEYS.forEach((name) => localStorage.removeItem(name));
  return { ...state, ...moved };
};

export const useApp = () => {
  const [state, setState] = useState<AppState | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextNotice = useRef(0);

  const dismiss = useCallback((id: number) => setNotices((all) => all.filter((n) => n.id !== id)), []);

  const notify = useCallback(
    (kind: Notice['kind'], text: string) => {
      const id = nextNotice.current++;
      setNotices((all) => [...all.slice(-3), { id, kind, text }]);
      if (kind === 'success') setTimeout(() => dismiss(id), NOTICE_MS);
    },
    [dismiss],
  );

  // Runs an action and shows its failure, so no rejection goes unnoticed.
  const attempt = useCallback(
    async <T>(action: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await action();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : String(err));
        return undefined;
      }
    },
    [notify],
  );

  useEffect(() => {
    window.electronAPI
      .getState()
      .then(importOldSettings)
      .then(setState)
      .catch((err: Error) => setStartError(err.message));
  }, []);

  useEffect(
    () =>
      window.electronAPI.onJobUpdate((update: JobUpdate) => {
        setQueue((items) => items.map((item) => (item.id === update.id ? { ...item, message: undefined, done: null, total: null, ...update } : item)));
        const { entry } = update;
        if (!entry) return;
        setState((s) => s && { ...s, history: [entry, ...s.history.filter((h) => h.id !== entry.id)] });
        if (entry.status === 'done') setSelectedId((current) => current ?? entry.id);
      }),
    [],
  );

  const addFiles = useCallback(
    async (load: () => ReturnType<typeof window.electronAPI.pickFiles>) => {
      const result = await attempt(load);
      if (!result) return;
      result.problems.forEach((problem) => notify('error', problem));
      const waiting = new Set(queue.filter((q) => q.status === 'ready' || isActive(q)).map((q) => q.path));
      const fresh = result.added.filter((file) => !waiting.has(file.path) && waiting.add(file.path));
      const repeated = result.added.length - fresh.length;
      if (repeated) notify('success', `${plural(repeated, 'file')} already in the list, so not added again.`);
      setQueue((items) => [...items, ...fresh.map((file): QueueItem => ({ ...file, status: 'ready' }))]);
    },
    [attempt, notify, queue],
  );

  const start = useCallback(
    (ids: string[]) => {
      setSelectedId((current) => (current && ids.includes(current) ? null : current));
      return attempt(() => window.electronAPI.startJobs(ids));
    },
    [attempt],
  );
  const cancel = useCallback((ids: string[]) => attempt(() => window.electronAPI.cancelJobs(ids)), [attempt]);

  const remove = useCallback((ids: string[]) => {
    setQueue((items) => items.filter((item) => !ids.includes(item.id) || isActive(item)));
    setSelectedId((current) => (current && ids.includes(current) ? null : current));
  }, []);

  const setHistory = useCallback((history: HistoryEntry[]) => setState((s) => s && { ...s, history }), []);

  const markSaved = useCallback((saved: Record<string, string>) => {
    const mark = (entry: HistoryEntry): HistoryEntry => (saved[entry.id] ? { ...entry, savedPath: saved[entry.id] } : entry);
    setState((s) => s && { ...s, history: s.history.map(mark) });
    setQueue((items) => items.map((item) => (item.entry ? { ...item, entry: mark(item.entry) } : item)));
  }, []);

  const save = useCallback(
    async (id: string) => {
      const file = await attempt(() => window.electronAPI.saveResult(id));
      if (!file) return;
      markSaved({ [id]: file });
      notify('success', `Saved to ${file}`);
    },
    [attempt, markSaved, notify],
  );

  const saveAll = useCallback(
    async (ids: string[]) => {
      const saved = await attempt(() => window.electronAPI.saveResults(ids));
      if (!saved) return;
      markSaved(saved);
      notify('success', `Saved ${plural(Object.keys(saved).length, 'file')}.`);
    },
    [attempt, markSaved, notify],
  );

  const copy = useCallback(
    async (id: string) => {
      const done = await attempt(() => window.electronAPI.copyResult(id).then(() => true));
      if (done) notify('success', 'Copied the full Markdown.');
    },
    [attempt, notify],
  );

  const show = useCallback((id: string) => attempt(() => window.electronAPI.showResult(id)), [attempt]);

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const settings = await attempt(() => window.electronAPI.updateSettings(patch));
      if (settings) setState((s) => s && { ...s, settings });
    },
    [attempt],
  );

  return {
    state, setState, startError, queue, selectedId, setSelectedId, notices, dismiss, notify, attempt,
    addFiles, start, cancel, remove, save, saveAll, copy, show, updateSettings, setHistory,
  };
};

export type AppModel = ReturnType<typeof useApp>;
