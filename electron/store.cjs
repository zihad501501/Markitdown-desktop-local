// Settings, history and the API key, kept in the user's profile folder.
const fs = require('node:fs');
const path = require('node:path');

const MODES = ['auto', 'local', 'ai'];
const THEMES = ['system', 'light', 'dark'];
const HISTORY_LIMIT = 200;

const DEFAULTS = Object.freeze({
  mode: 'auto',
  model: 'flash',
  instructions: '',
  keepImages: false,
  outputDir: null,
  theme: 'dark',
});

const VALID = {
  mode: (v) => MODES.includes(v),
  model: (v) => typeof v === 'string' && /^[\w.:-]{1,80}$/.test(v),
  instructions: (v) => typeof v === 'string' && v.length <= 4000,
  keepImages: (v) => typeof v === 'boolean',
  outputDir: (v) => v === null || (typeof v === 'string' && path.isAbsolute(v)),
  theme: (v) => THEMES.includes(v),
};

// Antivirus and backup programs lock files for a moment on Windows.
function patiently(action) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return action();
    } catch (err) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(err.code) || attempt === 10) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

// Returns undefined for a damaged file, which is kept for inspection. A file that exists but
// cannot be read is an error: starting without it would overwrite good data later.
function readJson(file, missing) {
  let content;
  try {
    content = patiently(() => fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return missing;
    throw new Error(`${file} cannot be read (${err.code}). Close other programs that may be using it, then start the app again.`, { cause: err });
  }
  try {
    return JSON.parse(content);
  } catch (err) {
    console.error(`${file} is damaged: ${err.message}`);
    patiently(() => fs.renameSync(file, `${file}.damaged`));
    return undefined;
  }
}

// Write beside the target, then rename, so a crash cannot leave half a file.
function writeFile(file, data) {
  patiently(() => fs.writeFileSync(`${file}.tmp`, data));
  patiently(() => fs.renameSync(`${file}.tmp`, file));
}

function validSettings(values) {
  const clean = {};
  for (const [name, isValid] of Object.entries(VALID)) {
    if (values && Object.hasOwn(values, name) && isValid(values[name])) clean[name] = values[name];
  }
  return clean;
}

class Store {
  constructor(folder, safeStorage) {
    this.safeStorage = safeStorage;
    this.files = {
      settings: path.join(folder, 'settings.json'),
      history: path.join(folder, 'history.json'),
      key: path.join(folder, 'api-key.bin'),
      results: path.join(folder, 'results'),
    };
    fs.mkdirSync(this.files.results, { recursive: true });
    this.settings = { ...DEFAULTS, ...validSettings(readJson(this.files.settings, {})) };
    const history = readJson(this.files.history, []);
    this.history = Array.isArray(history) ? history.filter((h) => h && typeof h.id === 'string') : [];
    this.key = this.loadKey();
    // Without its list, every result would look like a stray one.
    if (Array.isArray(history)) this.removeStrayResults();
  }

  updateSettings(patch) {
    const clean = validSettings(patch);
    const refused = Object.keys(patch ?? {}).filter((name) => !Object.hasOwn(clean, name));
    if (refused.length) throw new Error(`Invalid setting: ${refused.join(', ')}`);
    this.settings = { ...this.settings, ...clean };
    writeFile(this.files.settings, JSON.stringify(this.settings, null, 2));
    return this.settings;
  }

  get canEncrypt() {
    if (!this.safeStorage.isEncryptionAvailable()) return false;
    return process.platform !== 'linux' || this.safeStorage.getSelectedStorageBackend() !== 'basic_text';
  }

  loadKey() {
    try {
      return this.safeStorage.decryptString(patiently(() => fs.readFileSync(this.files.key)));
    } catch (err) {
      if (err.code !== 'ENOENT') console.error(`The saved API key could not be read: ${err.message}`);
      return '';
    }
  }

  // Without OS encryption the key is only kept until the app closes.
  setKey(key) {
    this.key = key;
    if (!key) fs.rmSync(this.files.key, { force: true });
    else if (this.canEncrypt) writeFile(this.files.key, this.safeStorage.encryptString(key));
  }

  keyStatus() {
    return {
      hasKey: Boolean(this.key),
      provider: this.key ? (this.key.startsWith('sk-') ? 'openai' : 'gemini') : null,
      hint: this.key.length > 12 ? this.key.slice(-4) : '',
      saved: this.canEncrypt,
    };
  }

  resultFile(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Unknown file.');
    return path.join(this.files.results, `${id}.md`);
  }

  addHistory(entry) {
    this.history = [entry, ...this.history.filter((h) => h.id !== entry.id)];
    this.dropResults(this.history.splice(HISTORY_LIMIT));
    this.saveHistory();
  }

  updateHistory(id, patch) {
    this.history = this.history.map((h) => (h.id === id ? { ...h, ...patch } : h));
    this.saveHistory();
  }

  removeHistory(id) {
    this.dropResults(this.history.filter((h) => h.id === id));
    this.history = this.history.filter((h) => h.id !== id);
    this.saveHistory();
  }

  clearHistory() {
    this.dropResults(this.history);
    this.history = [];
    this.saveHistory();
  }

  dropResults(entries) {
    for (const entry of entries) fs.rmSync(this.resultFile(entry.id), { force: true });
  }

  // Results whose history entry was never written, for example after a power cut.
  removeStrayResults() {
    const known = new Set(this.history.map((h) => `${h.id}.md`));
    for (const name of fs.readdirSync(this.files.results)) {
      if (!known.has(name)) fs.rmSync(path.join(this.files.results, name), { force: true, recursive: true });
    }
  }

  saveHistory() {
    writeFile(this.files.history, JSON.stringify(this.history));
  }
}

module.exports = { Store, DEFAULTS };
