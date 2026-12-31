const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { JobQueue, backendEnvironment, Backend } = require('../electron/jobs.cjs');
const { FileRegistry, copyUnique } = require('../electron/files.cjs');
const { Store } = require('../electron/store.cjs');

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const encryption = (available = true) => ({
  isEncryptionAvailable: () => available,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (s) => Buffer.from(s).map((b) => b ^ 1),
  decryptString: (b) => Buffer.from(b).map((x) => x ^ 1).toString(),
});

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markitdown-unit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeQueue() {
  const started = new Map();
  const finished = [];
  const queue = new JobQueue({
    limit: 2,
    convert: (job, onProgress) => {
      let finish;
      const done = new Promise((resolve) => (finish = resolve));
      const run = { finish, onProgress, killed: false };
      started.set(job.id, run);
      return { done, kill: () => { run.killed = true; finish({ type: 'error' }); } };
    },
    onUpdate: () => {},
    onFinish: async (job, reply) => finished.push([job.id, reply.type]),
  });
  return { queue, started, finished };
}

test('the queue runs two jobs at a time and only one .ppt', async () => {
  const { queue, started, finished } = makeQueue();
  for (const [id, type] of [['a', 'ppt'], ['b', 'ppt'], ['c', 'pdf'], ['d', 'pdf']]) queue.add({ id, type });
  queue.add({ id: 'a', type: 'ppt' });
  assert.deepEqual([...started.keys()], ['a', 'c']);
  started.get('a').finish({ type: 'result' });
  await tick();
  assert.deepEqual([...started.keys()], ['a', 'c', 'b']);
  assert.deepEqual(finished, [['a', 'result']]);
});

test('cancel removes waiting jobs, stops running ones and lets Office finish its step', async () => {
  const { queue, started, finished } = makeQueue();
  for (const id of ['a', 'b', 'c']) queue.add({ id, type: 'doc' });
  queue.cancel('c');
  queue.cancel('a');
  assert.ok(started.get('a').killed);
  started.get('b').onProgress({ uninterruptible: true });
  queue.cancel('b');
  assert.ok(!started.get('b').killed);
  started.get('b').onProgress({ uninterruptible: false });
  assert.ok(started.get('b').killed);
  await tick();
  assert.deepEqual(finished, [['a', 'cancelled'], ['b', 'cancelled']]);
  assert.ok(!started.has('c'));
});

test('a missing engine is reported, not thrown', async () => {
  const backend = new Backend({ packaged: true, resourcesPath: path.join(os.tmpdir(), 'nowhere') });
  const reply = await backend.run({}).done;
  assert.equal(reply.code, 'SETUP');
  assert.equal(backend.children.size, 0);
});

test('keys in the environment do not reach the backend', () => {
  process.env.OPENAI_API_KEY = process.env.GEMINI_API_KEY = 'x';
  const env = backendEnvironment();
  assert.ok(!('OPENAI_API_KEY' in env) && !('GEMINI_API_KEY' in env));
});

test('settings are validated and survive; damaged files are set aside', (t) => {
  const dir = folder(t);
  const store = new Store(dir, encryption());
  store.updateSettings({ theme: 'light' });
  assert.throws(() => store.updateSettings({ theme: 'pink' }), /Invalid setting: theme/);
  assert.throws(() => store.updateSettings({ unknown: 1 }), /unknown/);
  assert.equal(new Store(dir, encryption()).settings.theme, 'light');
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ broken');
  assert.equal(new Store(dir, encryption()).settings.theme, 'dark');
  assert.ok(fs.existsSync(path.join(dir, 'settings.json.damaged')));
});

test('a locked file is retried, and an unreadable one is never replaced by defaults', (t) => {
  const dir = folder(t);
  const store = new Store(dir, encryption());
  const rename = fs.renameSync;
  let refusals = 2;
  t.mock.method(fs, 'renameSync', (...args) => {
    if (refusals-- > 0) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    return rename(...args);
  });
  store.updateSettings({ theme: 'light' });
  t.mock.restoreAll();
  assert.equal(new Store(dir, encryption()).settings.theme, 'light');
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (String(file).endsWith('settings.json')) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return read(file, ...rest);
  });
  assert.throws(() => new Store(dir, encryption()), /cannot be read \(EBUSY\)/);
  t.mock.restoreAll();
  assert.equal(new Store(dir, encryption()).settings.theme, 'light');
});

test('a damaged history does not delete the stored results', (t) => {
  const dir = folder(t);
  const store = new Store(dir, encryption());
  const id = '00000000-0000-0000-0000-000000000001';
  fs.writeFileSync(store.resultFile(id), 'x');
  fs.writeFileSync(path.join(dir, 'history.json'), '[{ broken');
  assert.deepEqual(new Store(dir, encryption()).history, []);
  assert.ok(fs.existsSync(store.resultFile(id)));
  assert.ok(fs.existsSync(path.join(dir, 'history.json.damaged')));
});

test('the key is written only when it can be encrypted', (t) => {
  const dir = folder(t);
  const store = new Store(dir, encryption());
  store.setKey('AIzaSecretSecret');
  assert.ok(!fs.readFileSync(path.join(dir, 'api-key.bin')).includes('Secret'));
  assert.equal(new Store(dir, encryption()).key, 'AIzaSecretSecret');
  assert.deepEqual(store.keyStatus(), { hasKey: true, provider: 'gemini', hint: 'cret', saved: true });
  store.setKey('');
  assert.ok(!fs.existsSync(path.join(dir, 'api-key.bin')));
  const plain = new Store(dir, encryption(false));
  plain.setKey('sk-abc');
  assert.ok(!fs.existsSync(path.join(dir, 'api-key.bin')));
});

test('history is limited and its results are deleted with it', (t) => {
  const store = new Store(folder(t), encryption());
  const ids = Array.from({ length: 202 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`);
  for (const id of ids) {
    fs.writeFileSync(store.resultFile(id), 'x');
    store.addHistory({ id });
  }
  assert.equal(store.history.length, 200);
  assert.equal(fs.readdirSync(store.files.results).length, 200);
  assert.throws(() => store.resultFile('../../x'));
  store.clearHistory();
  assert.equal(fs.readdirSync(store.files.results).length, 0);
});

test('folders are searched for supported files, and names never collide', async (t) => {
  const dir = folder(t);
  fs.mkdirSync(path.join(dir, 'sub'));
  for (const name of ['a.pdf', 'b.exe', 'sub/c.DOCX']) fs.writeFileSync(path.join(dir, name), 'x');
  const { added, problems } = await new FileRegistry().add([dir, path.join(dir, 'missing.pdf')]);
  assert.deepEqual(added.map((f) => f.name), ['a.pdf', 'c.DOCX']);
  assert.match(problems[0], /missing\.pdf.*ENOENT/);
  const names = [];
  for (let i = 0; i < 3; i += 1) names.push(path.basename(await copyUnique(path.join(dir, 'a.pdf'), dir, 'a.b.pdf')));
  assert.deepEqual(names, ['a.b.md', 'a.b (1).md', 'a.b (2).md']);
});
