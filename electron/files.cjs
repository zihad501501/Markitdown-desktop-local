// The files the user has chosen. The page only ever sees an id, so it can never
// ask for a file that was not picked in a dialog or dropped on the window.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');

const GROUPS = {
  Documents: ['pdf', 'docx', 'doc', 'rtf', 'odt', 'pptx', 'ppt', 'epub', 'msg', 'txt', 'md'],
  Spreadsheets: ['xlsx', 'xlsm', 'xls', 'csv', 'tsv'],
  Images: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'],
  'Web and data': ['html', 'htm', 'xml', 'json', 'ipynb', 'yaml', 'yml'],
  'Audio and video': ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac', 'mp4', 'mov', 'webm'],
  Archives: ['zip', 'tar', 'tgz', 'gz', 'bz2', 'xz'],
};
const SUPPORTED = new Set(Object.values(GROUPS).flat());
const FOLDER_LIMIT = 500;

const extensionOf = (file) => path.extname(file).slice(1).toLowerCase();

class FileRegistry {
  constructor() {
    this.files = new Map();
  }

  // Folders are expanded to the supported files inside them.
  async add(paths) {
    const added = [];
    const problems = [];
    for (const item of paths) {
      try {
        const stats = await fs.stat(item);
        if (stats.isDirectory()) {
          const found = await this.walk(item);
          if (!found.length) problems.push(`“${path.basename(item)}” has no supported files.`);
          if (found.length === FOLDER_LIMIT) problems.push(`Only the first ${FOLDER_LIMIT} files of “${path.basename(item)}” were added.`);
          for (const file of found) added.push(this.register(file, (await fs.stat(file)).size));
        } else {
          added.push(this.register(item, stats.size));
        }
      } catch (err) {
        problems.push(`“${path.basename(item)}” could not be opened (${err.code ?? err.message}).`);
      }
    }
    return { added, problems };
  }

  async walk(folder) {
    const found = [];
    const pending = [folder];
    while (pending.length && found.length < FOLDER_LIMIT) {
      const current = pending.shift();
      const entries = await fs.readdir(current, { withFileTypes: true });
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) pending.push(full);
        else if (entry.isFile() && SUPPORTED.has(extensionOf(full)) && found.length < FOLDER_LIMIT) found.push(full);
      }
    }
    return found;
  }

  register(file, size) {
    const id = crypto.randomUUID();
    const info = { id, path: file, name: path.basename(file), type: extensionOf(file), size };
    this.files.set(id, info);
    return info;
  }

  get(id) {
    const info = this.files.get(id);
    if (!info) throw new Error('Unknown file.');
    return info;
  }
}

// Copy without ever replacing a file: report.md, report (1).md, report (2).md …
async function copyUnique(source, folder, name) {
  const base = path.parse(name).name;
  for (let n = 0; ; n += 1) {
    const target = path.join(folder, n ? `${base} (${n}).md` : `${base}.md`);
    try {
      await fs.copyFile(source, target, constants.COPYFILE_EXCL);
      return target;
    } catch (err) {
      if (err.code !== 'EEXIST' || n > 9999) throw err;
    }
  }
}

module.exports = { FileRegistry, GROUPS, copyUnique };
