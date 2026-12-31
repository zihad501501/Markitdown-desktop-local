const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Backend, JobQueue } = require('./jobs.cjs');
const { FileRegistry, GROUPS, copyUnique } = require('./files.cjs');
const { Store } = require('./store.cjs');

const PROJECT_ROOT = path.join(__dirname, '..');
const PAGE_URL = (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) || pathToFileURL(path.join(PROJECT_ROOT, 'dist', 'index.html')).href;
const READ_LIMIT = 400_000;

// One profile folder for the development and the installed app. Tests use their own.
app.setPath('userData', process.env.MARKITDOWN_USER_DATA || path.join(app.getPath('appData'), 'markitdown-app'));

let mainWindow = null;
let store;
let queue;
const registry = new FileRegistry();
const backend = new Backend({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, projectRoot: PROJECT_ROOT });
const tempFolder = () => path.join(app.getPath('userData'), 'conversion-temp');
// Which model "flash" or "pro" turned out to be, so it is not looked up for every file.
const knownModels = new Map();

function openInBrowser(url) {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url).catch((err) => console.error(err.message));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 640,
    minHeight: 520,
    title: 'MarkItDown Desktop',
    icon: path.join(PROJECT_ROOT, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1A1A1A' : '#F7F5F0',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.loadURL(PAGE_URL).catch((err) => dialog.showErrorBox('MarkItDown Desktop', `The window could not be loaded: ${err.message}`));
}

// The window only ever shows the app itself. Links open in the normal browser.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => {
    if (event.url.split('#')[0] === PAGE_URL || event.url === `${PAGE_URL}/`) return;
    event.preventDefault();
    openInBrowser(event.url);
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

function publish(update) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('jobs:update', update);
}

function convertJob(job, onProgress) {
  const workDir = path.join(tempFolder(), job.id);
  fs.mkdirSync(workDir, { recursive: true });
  const { mode, model, instructions, keepImages } = job.settings;
  return backend.run(
    {
      action: 'convert',
      path: job.path,
      output: path.join(workDir, 'result.md'),
      workDir,
      mode,
      model: knownModels.get(model) ?? model,
      instructions,
      keepImages,
      apiKey: mode === 'local' ? '' : store.key,
    },
    onProgress,
  );
}

async function finishJob(job, reply, durationMs) {
  const workDir = path.join(tempFolder(), job.id);
  const entry = {
    id: job.id, name: job.name, path: job.path, type: job.type, size: job.size,
    finishedAt: new Date().toISOString(), durationMs, savedPath: null,
  };
  if (reply.type === 'result') {
    const { chars, warnings, engine, model } = reply;
    if (model && ['flash', 'pro'].includes(job.settings.model) && !warnings.length) knownModels.set(job.settings.model, model);
    try {
      await fs.promises.copyFile(path.join(workDir, 'result.md'), store.resultFile(job.id));
      Object.assign(entry, { status: 'done', chars, warnings, engine, model });
      if (job.settings.outputDir) {
        try {
          entry.savedPath = await copyUnique(store.resultFile(job.id), job.settings.outputDir, job.name);
        } catch (err) {
          entry.warnings = [...warnings, `Could not save to ${job.settings.outputDir} (${err.code ?? err.message}). Use Save instead.`];
        }
      }
    } catch (err) {
      Object.assign(entry, { status: 'failed', code: 'STORAGE', error: `The result could not be stored (${err.code ?? err.message}). Check your free disk space.` });
    }
  } else if (reply.type === 'cancelled') {
    entry.status = 'cancelled';
  } else {
    Object.assign(entry, { status: 'failed', code: reply.code, error: reply.message });
  }
  await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    .catch((err) => console.error(`Temporary files remain until the next start: ${err.message}`));
  if (entry.status !== 'cancelled') {
    try {
      store.addHistory(entry);
    } catch (err) {
      // The page must still hear that the file is finished.
      entry.warnings = [...(entry.warnings ?? []), `The history could not be saved (${err.code ?? err.message}), so this entry disappears when the app closes.`];
    }
  }
  publish({ id: job.id, status: entry.status, entry: entry.status === 'cancelled' ? null : entry });
}

function text(value, limit) {
  if (typeof value !== 'string' || value.length > limit) throw new Error('Invalid request.');
  return value;
}

function idList(value) {
  if (!Array.isArray(value) || value.length > 5000 || value.some((id) => typeof id !== 'string')) throw new Error('Invalid request.');
  return value;
}

function historyEntry(id) {
  const entry = store.history.find((h) => h.id === id && h.status === 'done');
  if (!entry || !fs.existsSync(store.resultFile(id))) throw new Error('This result is no longer available. Convert the file again.');
  return entry;
}

const nameFor = (entry) => `${path.parse(entry.name).name}.md`;

const handlers = {
  'app:state': () => ({
    settings: store.settings,
    key: store.keyStatus(),
    history: store.history,
    formats: GROUPS,
    version: app.getVersion(),
  }),

  'files:pick': async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'All supported files', extensions: Object.values(GROUPS).flat() },
        ...Object.entries(GROUPS).map(([name, extensions]) => ({ name, extensions })),
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return canceled ? { added: [], problems: [] } : registry.add(filePaths);
  },
  'files:drop': (paths) => registry.add(idList(paths).filter((p) => path.isAbsolute(p))),

  'jobs:start': (ids) => {
    const settings = { ...store.settings };
    for (const id of idList(ids)) queue.add({ ...registry.get(id), settings });
  },
  'jobs:cancel': (ids) => idList(ids).forEach((id) => queue.cancel(id)),

  'results:read': async (id) => {
    historyEntry(id);
    const content = await fs.promises.readFile(store.resultFile(id), 'utf8');
    return { text: content.slice(0, READ_LIMIT), truncated: content.length > READ_LIMIT };
  },
  'results:copy': async (id) => {
    historyEntry(id);
    clipboard.writeText(await fs.promises.readFile(store.resultFile(id), 'utf8'));
  },
  'results:save': async (id) => {
    const entry = historyEntry(id);
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Markdown',
      defaultPath: path.join(store.settings.outputDir ?? path.dirname(entry.path), nameFor(entry)),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (canceled || !filePath) return null;
    await fs.promises.copyFile(store.resultFile(id), filePath);
    store.updateHistory(id, { savedPath: filePath });
    return filePath;
  },
  'results:save-all': async (ids) => {
    const entries = idList(ids).map(historyEntry);
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Save all to folder',
      buttonLabel: 'Save here',
      defaultPath: store.settings.outputDir ?? undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled) return null;
    const saved = {};
    for (const entry of entries) {
      saved[entry.id] = await copyUnique(store.resultFile(entry.id), filePaths[0], entry.name);
      store.updateHistory(entry.id, { savedPath: saved[entry.id] });
    }
    return saved;
  },
  'results:show': (id) => {
    const { savedPath } = historyEntry(id);
    if (!savedPath || !fs.existsSync(savedPath)) throw new Error('The saved file was moved or deleted.');
    shell.showItemInFolder(savedPath);
  },

  'settings:update': (patch) => {
    // Folders are only set through the folder dialog.
    if (patch?.outputDir) throw new Error('Invalid request.');
    const settings = store.updateSettings(patch);
    nativeTheme.themeSource = settings.theme;
    return settings;
  },
  'settings:pick-folder': async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose where to save Markdown files',
      defaultPath: store.settings.outputDir ?? app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return canceled ? store.settings : store.updateSettings({ outputDir: filePaths[0] });
  },
  'settings:open-folder': async () => {
    const problem = store.settings.outputDir ? await shell.openPath(store.settings.outputDir) : 'No folder is set.';
    if (problem) throw new Error(`The folder could not be opened. ${problem}`);
  },
  // Version 0 kept these in the page's storage, with the key unencrypted.
  'settings:import-old': (old) => {
    if (old?.apiKey && !store.key) store.setKey(text(old.apiKey, 500).trim());
    if (old?.customPrompt && !store.settings.instructions) store.updateSettings({ instructions: text(old.customPrompt, 100_000).slice(0, 4000) });
    if (['flash', 'pro'].includes(old?.selectedModel)) store.updateSettings({ model: old.selectedModel });
    return { settings: store.settings, key: store.keyStatus() };
  },

  'key:set': (key) => {
    const before = store.keyStatus().provider;
    store.setKey(text(key, 500).trim());
    knownModels.clear();
    // A model of one provider does not exist at the other.
    if (store.keyStatus().provider !== before) store.updateSettings({ model: 'flash' });
    return { key: store.keyStatus(), settings: store.settings };
  },
  'key:test': async () => {
    const reply = await backend.run({ action: 'check-key', apiKey: store.key, model: store.settings.model }).done;
    if (reply.type !== 'result') throw new Error(reply.message);
    return { provider: reply.provider, model: reply.model, models: reply.models };
  },

  'history:remove': (id) => {
    store.removeHistory(text(id, 40));
    return store.history;
  },
  'history:clear': () => {
    store.clearHistory();
    return store.history;
  },
};

function registerHandlers() {
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw new Error('Request refused.');
        return { ok: true, value: await handler(...args) };
      } catch (err) {
        return { ok: false, message: err.message };
      }
    });
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.zihad501501.markitdown-desktop');
    if (app.isPackaged && process.platform !== 'darwin') Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    fs.rmSync(tempFolder(), { recursive: true, force: true });
    store = new Store(app.getPath('userData'), safeStorage);
    nativeTheme.themeSource = store.settings.theme;
    queue = new JobQueue({ convert: convertJob, onUpdate: publish, onFinish: finishJob });
    registerHandlers();
    createWindow();
    app.on('activate', () => {
      if (!mainWindow) createWindow();
    });
  }).catch((err) => {
    dialog.showErrorBox('MarkItDown Desktop could not start', err.message);
    app.exit(1);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('will-quit', () => {
    queue?.shutdown();
    backend.killAll();
  });
}
