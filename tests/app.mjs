// Starts the real app and uses it the way a person does: node tests/app.mjs [path to the packaged .exe]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { backendCommand } = require('../electron/jobs.cjs');
const packagedExe = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markitdown-test-'));
const at = (...parts) => path.join(dir, ...parts);
const KEY = 'AIzaTestKeyThatMustStaySecret';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A stand-in for Google Gemini.
let aiRequests = 0;
const server = http.createServer((req, res) => {
  req.resume().on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') {
      res.end(JSON.stringify({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] }));
      return;
    }
    aiRequests += 1;
    res.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'TEXT FROM AI' }] } }] }));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

class App {
  async start() {
    const env = { ...process.env, MARKITDOWN_USER_DATA: at('profile'), MARKITDOWN_TEST_DIR: dir, GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${server.address().port}`, OPENAI_API_KEY: 'sk-from-environment' };
    const [command, args] = packagedExe ? [packagedExe, []] : [require('electron'), ['-r', path.join(ROOT, 'tests', 'stubs.cjs'), ROOT]];
    this.log = '';
    this.process = spawn(command, ['--remote-debugging-port=0', ...args], { env });
    this.exited = new Promise((resolve) => this.process.on('exit', resolve));
    for (const stream of [this.process.stdout, this.process.stderr]) stream.on('data', (d) => (this.log += d));
    const port = await this.until(() => this.log.match(/DevTools listening on ws:\/\/[^:]+:(\d+)/)?.[1], 'the app to start');
    const page = await this.until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('index.html')), 'the window');
    this.socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve) => (this.socket.onopen = resolve));
    this.pending = new Map();
    this.problems = [];
    this.next = 1;
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown') this.problems.push(message.params.exceptionDetails.exception?.description);
      if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') this.problems.push(message.params.entry.text);
      this.pending.get(message.id)?.(message);
    };
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.see('Drop');
  }

  send(method, params = {}) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async run(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async until(check, what, ms = 60_000) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
      const value = await check();
      if (value) return value;
    }
    throw new Error(`Timed out waiting for ${what}.\n${this.log.slice(-3000)}`);
  }

  text() { return this.run('document.body.innerText'); }
  see(words) { return this.until(async () => (await this.text()).includes(words), `“${words}”`); }

  async click(label) {
    const find = `((all, label) => all.find((e) => e.name === label) ?? all.find((e) => e.name.startsWith(label)))(
      [...document.querySelectorAll('button, label')].filter((e) => !e.disabled).map((element) => ({ element, name: (element.getAttribute('aria-label') ?? element.innerText).trim() })),
      ${JSON.stringify(label)})?.element`;
    await this.until(() => this.run(`Boolean(${find})`), `button “${label}”`);
    await this.run(`${find}.click()`);
  }

  async drop(files) {
    const { x, y } = await this.run(`(() => { const r = document.querySelector('section[aria-label="Add files"]').getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20 }; })()`);
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await this.send('Input.dispatchDragEvent', { type, x, y, data });
  }

  async shot(name) {
    if (!process.env.SCREENSHOTS) return;
    await wait(300);
    const { data } = await this.send('Page.captureScreenshot');
    fs.writeFileSync(path.join(process.env.SCREENSHOTS, `${packagedExe ? 'packaged-' : ''}${name}.png`), Buffer.from(data, 'base64'));
  }

  async close() {
    await this.run('window.close()').catch(() => {});
    await Promise.race([this.exited, wait(15_000).then(() => { throw new Error('The app did not close.'); })]);
  }
}

// Backend processes of this test, recognised by its folder being their working data.
const backends = () => {
  if (process.platform !== 'win32') return 0;
  const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${app.process.pid} -and $_.Name -match 'python|markitdown-backend' }).Count`;
  return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', script]).toString());
};
const output = (name) => fs.readFileSync(at('out', name), 'utf8');

const app = new App();
let passed = 0;
async function check(name, action) {
  const started = Date.now();
  await action();
  passed += 1;
  console.log(`ok  ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}

try {
  const { command } = backendCommand({ packaged: false, projectRoot: ROOT });
  execFileSync(command, [path.join(ROOT, 'python', 'tests', 'make_samples.py'), at('samples')]);
  for (const name of ['profile', 'out', 'picked']) fs.mkdirSync(at(name));
  fs.writeFileSync(at('profile', 'settings.json'), JSON.stringify({ outputDir: at('out') }));
  const samples = fs.readdirSync(at('samples'), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => at('samples', e.name));

  await app.start();
  await app.shot('1-start');

  await check('the page has no access to Node or to files that were not chosen', async () => {
    assert.equal(await app.run('typeof require + typeof process + typeof module'), 'undefinedundefinedundefined');
    assert.equal(await app.run(`electronAPI.addDroppedFiles([new File(['x'], 'C:/Windows/win.ini')]).then((r) => r.added.length)`), 0);
    await assert.rejects(app.run(`electronAPI.startJobs(['C:/Windows/win.ini'])`), /Unknown file/);
    await assert.rejects(app.run(`electronAPI.updateSettings({ outputDir: 'C:/' })`), /Invalid/);
    await assert.rejects(app.run(`electronAPI.readResult('../settings')`), /no longer available/);
  });

  await check('the window cannot be sent to another page, and inline scripts are blocked', async () => {
    const before = await app.run('location.href');
    await app.run(`location.href = 'file:///C:/Windows/win.ini'; 0`);
    await wait(500);
    assert.equal(await app.run('location.href'), before);
    await app.run(`(() => { const s = document.createElement('script'); s.textContent = 'window.hacked = 1'; document.body.append(s); })()`);
    assert.equal(await app.run('window.hacked'), undefined);
    app.problems = app.problems.filter((p) => !/Content Security Policy|Not allowed to load/i.test(p));
  });

  await check('a key from the old version is moved into encrypted storage', async () => {
    await app.run(`localStorage.setItem('apiKey', ${JSON.stringify(KEY)}); location.reload(); 0`);
    await wait(500);
    await app.until(() => app.run(`electronAPI.getState().then((s) => s.key.hasKey)`), 'the key');
    await app.see('Drop');
    assert.equal(await app.run(`localStorage.getItem('apiKey')`), null);
    assert.ok(!fs.readFileSync(at('profile', 'api-key.bin')).includes(KEY));
    assert.ok(!JSON.stringify(await app.run('electronAPI.getState()')).includes(KEY));
  });

  await check('the connection test names the model', async () => {
    await app.click('Settings');
    await app.click('Test connection');
    await app.see('Connected to Google Gemini. Files will use gemini-3.8-flash');
    await app.shot('2-settings');
    await app.click('Convert');
  });

  await check(`${samples.length} dropped files are converted, and the window stays responsive`, async () => {
    await app.drop(samples);
    await app.see(`${samples.length} files`);
    await app.drop([samples[0]]);
    await app.see('1 file already in the list');
    await app.click('Convert');
    await app.click(`Convert ${samples.length} files`);
    await app.see('Waiting');
    await app.shot('3-running');
    // Ask the app itself, because the list is off the screen when somebody opens another tab.
    // The time each answer takes shows whether the page or the main process is stuck. Counting drawn
    // frames would not work: Windows draws none while the window is covered or the screen is locked.
    let slowest = 0;
    let answers = 0;
    await app.until(async () => {
      const asked = Date.now();
      const finished = await app.run('electronAPI.getState().then((s) => s.history.length)');
      slowest = Math.max(slowest, Date.now() - asked);
      answers += 1;
      return finished >= samples.length;
    }, 'all files', 120_000);
    await app.until(async () => !/Waiting|of \d+ finished/.test(await app.text()), 'the list to show it');
    console.log(`    slowest answer of the app: ${slowest} ms (of ${answers})`);
    assert.ok(slowest < 1000, `The app was stuck for ${slowest} ms`);
  });

  await check('every file has the right result', async () => {
    const history = await app.run('electronAPI.getState().then((s) => s.history)');
    assert.equal(history.length, samples.length, `only finished: ${history.map((h) => h.name)}`);
    assert.deepEqual(history.filter((h) => h.status === 'done' && !h.savedPath).map((h) => [h.name, h.warnings]), []);
    const failed = Object.fromEntries(history.filter((h) => h.status === 'failed').map((h) => [h.name, h.code]));
    assert.deepEqual(failed, { 'damaged.pdf': 'CORRUPT', 'locked.pdf': 'PASSWORD', 'empty.txt': 'EMPTY' });
    assert.equal(output('বাংলা ফাইল.md'), 'বাংলা লেখা পরীক্ষা\n'.repeat(20000));
    assert.deepEqual([output('report.md'), output('report (1).md')].map((t) => t.includes('# Main title')).sort(), [false, true]);
    assert.match(output('stock.md'), /A\\\|B/);
    assert.match(output('slides.md'), /# Slide title/);
    assert.match(output('mixed.md'), /First page[\s\S]*TEXT FROM AI[\s\S]*Third page/);
    assert.match(output('bundle.md'), /inner\/report\.csv[\s\S]*Files not converted[\s\S]*bad\.pdf/);
    for (const name of ['photo.md', 'sound.md']) assert.equal(output(name), 'TEXT FROM AI\n');
    assert.equal(aiRequests, 3, 'only the image, the recording and one scanned page may go online');
    assert.deepEqual(fs.readdirSync(at('profile', 'conversion-temp')), []);
  });

  await check('the preview shows the document without loading remote pictures', async () => {
    await app.run(`[...document.querySelectorAll('li button[aria-pressed]')].find((b) => b.innerText.startsWith('page.html')).click()`);
    await app.see('[Image: remote]');
    assert.equal(await app.run(`document.querySelector('.prose h1').innerText`), 'Web page');
    await app.run(`[...document.querySelectorAll('li button[aria-pressed]')].find((b) => b.innerText.startsWith('stock.xlsx')).click()`);
    await app.until(() => app.run(`document.querySelectorAll('.prose table br').length > 0`), 'the table');
    await app.run(`document.querySelector('section[aria-label="Result"]').scrollIntoView()`);
    await app.shot('4-result');
  });

  if (!packagedExe) {
    await check('browse, save, save all, copy, show in folder and links', async () => {
      await app.run(`[...document.querySelectorAll('li button[aria-pressed]')].find((b) => b.innerText.startsWith('page.html')).click()`);
      await app.see('Web page');
      await app.run(`document.querySelector('.prose a').click()`);
      await app.until(() => fs.existsSync(at('browser.log')), 'the link');
      assert.equal(fs.readFileSync(at('browser.log'), 'utf8'), 'https://example.com/\n');
      await app.click('Copy');
      await app.see('Copied the full Markdown');
      assert.match(fs.readFileSync(at('clipboard.log'), 'utf8'), /# Web page/);
      await app.click('Save');
      await app.until(() => fs.existsSync(at('saved as.md')), 'the saved file', 5000);
      await app.click('Show in folder');
      await app.until(() => fs.existsSync(at('shown.log')), 'the folder');
      await app.click('Save all');
      await app.see('Saved 12 files');
      assert.equal(fs.readdirSync(at('picked')).length, 12);
      await app.click('Browse files');
      await app.click('Convert 1 file');
      await app.until(() => fs.existsSync(at('out', 'report (2).md')), 'the browsed file');
    });
  }

  await check('a failed file can be tried again', async () => {
    fs.copyFileSync(at('samples', 'text.pdf'), at('samples', 'damaged.pdf'));
    await app.click('Try damaged.pdf again');
    await app.until(() => fs.existsSync(at('out', 'damaged.md')), 'the retried file');
  });

  await check('a long conversion can be cancelled and leaves nothing behind', async () => {
    await app.click('Clear list');
    await app.drop([at('samples', 'big', 'huge.pdf')]);
    await app.click('Convert 1 file');
    await app.see('of 4000');
    assert.equal(backends(), 1);
    await app.click('Cancel huge.pdf');
    await app.see('Cancelled');
    await app.until(() => backends() === 0, 'the backend to stop', 10_000);
    assert.deepEqual(fs.readdirSync(at('profile', 'conversion-temp')), []);
    assert.ok(!fs.existsSync(at('out', 'huge.md')));
  });

  await check('closing during a conversion stops everything', async () => {
    await app.click('Settings');
    await app.run(`(() => { const s = document.querySelector('#theme'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'light'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await app.until(() => app.run(`matchMedia('(prefers-color-scheme: light)').matches`), 'the light theme');
    await app.shot('5-light');
    await app.click('Convert');
    await app.click('Try huge.pdf again');
    await app.see('of 4000');
    assert.deepEqual(app.problems, []);
    await app.close();
    await app.until(() => backends() === 0, 'the backend to stop', 10_000);
  });

  await check('settings, key and history survive a restart', async () => {
    await app.start();
    assert.ok(await app.run(`matchMedia('(prefers-color-scheme: light)').matches`));
    const state = await app.run('electronAPI.getState()');
    assert.ok(state.key.hasKey);
    await app.click('History');
    await app.see('converted,');
    await app.run(`(() => { const s = document.querySelector('input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, 'slides'); s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await app.until(() => app.run(`document.querySelectorAll('section[aria-label=History] li').length === 1`), 'the search');
    await app.run(`document.querySelector('section[aria-label=History] li button').click()`);
    await app.see('Slide title');
    await app.shot('6-history');
    assert.deepEqual(app.problems, []);
    await app.close();
  });

  console.log(`\n${passed} checks passed${packagedExe ? ' on the packaged app' : ''}.`);
} catch (err) {
  console.error(`\nFAILED: ${err.stack}`);
  if (app.process?.exitCode === null) await app.shot('failure').catch(() => {});
  process.exitCode = 1;
} finally {
  if (app.process?.exitCode === null) app.process.kill();
  server.close();
  server.closeAllConnections();
  await wait(500);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
