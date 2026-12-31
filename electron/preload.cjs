const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(channel, ...args) {
  const reply = await ipcRenderer.invoke(channel, ...args);
  if (!reply.ok) throw new Error(reply.message);
  return reply.value;
}

contextBridge.exposeInMainWorld('electronAPI', {
  getState: () => call('app:state'),
  pickFiles: () => call('files:pick'),
  // Only real files from a drop have a path here. The page cannot make one up.
  addDroppedFiles: (files) => call('files:drop', files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
  startJobs: (ids) => call('jobs:start', ids),
  cancelJobs: (ids) => call('jobs:cancel', ids),
  onJobUpdate: (listener) => {
    const handler = (_event, update) => listener(update);
    ipcRenderer.on('jobs:update', handler);
    return () => ipcRenderer.removeListener('jobs:update', handler);
  },
  readResult: (id) => call('results:read', id),
  copyResult: (id) => call('results:copy', id),
  saveResult: (id) => call('results:save', id),
  saveResults: (ids) => call('results:save-all', ids),
  showResult: (id) => call('results:show', id),
  updateSettings: (patch) => call('settings:update', patch),
  pickOutputFolder: () => call('settings:pick-folder'),
  openOutputFolder: () => call('settings:open-folder'),
  setApiKey: (key) => call('key:set', key),
  testApiKey: () => call('key:test'),
  importOldSettings: (old) => call('settings:import-old', old),
  removeHistory: (id) => call('history:remove', id),
  clearHistory: () => call('history:clear'),
});
