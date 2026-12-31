export type Mode = 'auto' | 'local' | 'ai';
export type Theme = 'system' | 'light' | 'dark';
export type Status = 'ready' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface Settings {
  mode: Mode;
  model: string;
  instructions: string;
  keepImages: boolean;
  outputDir: string | null;
  theme: Theme;
}

export interface KeyStatus {
  hasKey: boolean;
  provider: 'gemini' | 'openai' | null;
  hint: string;
  saved: boolean;
}

export interface FileInfo {
  id: string;
  path: string;
  name: string;
  type: string;
  size: number;
}

export interface HistoryEntry extends FileInfo {
  status: 'done' | 'failed';
  finishedAt: string;
  durationMs: number;
  savedPath: string | null;
  chars?: number;
  warnings?: string[];
  engine?: 'local' | 'ai' | 'mixed';
  model?: string | null;
  code?: string;
  error?: string;
}

export interface JobUpdate {
  id: string;
  status: Status;
  message?: string;
  done?: number | null;
  total?: number | null;
  entry?: HistoryEntry | null;
}

export interface QueueItem extends FileInfo {
  status: Status;
  message?: string;
  done?: number | null;
  total?: number | null;
  entry?: HistoryEntry | null;
}

export interface AppState {
  settings: Settings;
  key: KeyStatus;
  history: HistoryEntry[];
  formats: Record<string, string[]>;
  version: string;
}

export interface KeyTest {
  provider: 'gemini' | 'openai';
  model: string;
  models: string[];
}

interface AddedFiles {
  added: FileInfo[];
  problems: string[];
}

export interface ElectronAPI {
  getState: () => Promise<AppState>;
  pickFiles: () => Promise<AddedFiles>;
  addDroppedFiles: (files: File[]) => Promise<AddedFiles>;
  startJobs: (ids: string[]) => Promise<void>;
  cancelJobs: (ids: string[]) => Promise<void>;
  onJobUpdate: (listener: (update: JobUpdate) => void) => () => void;
  readResult: (id: string) => Promise<{ text: string; truncated: boolean }>;
  copyResult: (id: string) => Promise<void>;
  saveResult: (id: string) => Promise<string | null>;
  saveResults: (ids: string[]) => Promise<Record<string, string> | null>;
  showResult: (id: string) => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>;
  pickOutputFolder: () => Promise<Settings>;
  openOutputFolder: () => Promise<void>;
  setApiKey: (key: string) => Promise<{ key: KeyStatus; settings: Settings }>;
  testApiKey: () => Promise<KeyTest>;
  importOldSettings: (old: Record<string, string | null>) => Promise<{ settings: Settings; key: KeyStatus }>;
  removeHistory: (id: string) => Promise<HistoryEntry[]>;
  clearHistory: () => Promise<HistoryEntry[]>;
}
