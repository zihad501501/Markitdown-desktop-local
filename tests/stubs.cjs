// Loaded before the app in tests (electron -r). Answers the system dialogs and records what
// would leave the app, so a test never touches the real clipboard or browser.
const fs = require('node:fs');
const path = require('node:path');
const electron = require('electron');

const folder = process.env.MARKITDOWN_TEST_DIR;
const record = (name) => (value) => fs.appendFileSync(path.join(folder, `${name}.log`), `${value}\n`);

electron.dialog.showOpenDialog = async (_window, options) => ({
  canceled: false,
  filePaths: options.properties.includes('openDirectory') ? [path.join(folder, 'picked')] : [path.join(folder, 'samples', 'report.csv')],
});
electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(folder, 'saved as.md') });
electron.clipboard.writeText = record('clipboard');
electron.shell.openExternal = async (url) => record('browser')(url);
electron.shell.showItemInFolder = record('shown');
