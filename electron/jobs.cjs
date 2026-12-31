// Runs conversions in separate Python processes: a few at a time, each can be cancelled.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

// Leaves processor time for the rest of the computer.
const MAX_RUNNING = Math.max(1, Math.min(3, Math.floor(os.cpus().length / 2) - 1));
const LOG_LIMIT = 8000;

function backendCommand({ packaged, resourcesPath, projectRoot }) {
  const windows = process.platform === 'win32';
  if (packaged) {
    return { command: path.join(resourcesPath, 'backend', windows ? 'markitdown-backend.exe' : 'markitdown-backend'), args: [] };
  }
  const venv = path.join(projectRoot, 'python', 'venv', ...(windows ? ['Scripts', 'python.exe'] : ['bin', 'python']));
  return {
    command: fs.existsSync(venv) ? venv : windows ? 'python' : 'python3',
    args: [path.join(projectRoot, 'python', 'main.py')],
  };
}

// The key is only ever taken from the app's settings, never from the computer's environment.
function backendEnvironment() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(OPENAI|GEMINI|GOOGLE)_(GENAI_)?API_KEY$/i.test(name)) delete env[name];
  }
  return env;
}

function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      .on('error', () => child.kill());
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (err) {
      if (err.code !== 'ESRCH') child.kill('SIGKILL');
    }
  }
}

class Backend {
  constructor(location) {
    this.location = location;
    this.children = new Set();
  }

  // Resolves with the final message: { type: 'result' | 'error', … }. Never rejects.
  run(request, onProgress = () => {}) {
    const { command, args } = backendCommand(this.location);
    const child = spawn(command, args, {
      env: backendEnvironment(),
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    this.children.add(child);
    let log = '';
    let final = null;
    child.stderr.setEncoding('utf8').on('data', (text) => {
      log = (log + text).slice(-LOG_LIMIT);
    });
    const lines = readline.createInterface({ input: child.stdout.setEncoding('utf8') });
    lines.on('line', (line) => {
      try {
        const message = JSON.parse(line);
        if (message.type === 'progress') {
          child.uninterruptible = message.uninterruptible;
          onProgress(message);
        } else {
          final = message;
        }
      } catch {
        log = `${log}\n${line}`.slice(-LOG_LIMIT);
      }
    });
    // Writing fails when the process could not start; 'error' or 'close' reports that.
    child.stdin.on('error', (err) => console.error(`Backend input: ${err.message}`));
    child.stdin.end(JSON.stringify(request));

    const done = new Promise((resolve) => {
      child.on('error', (err) => {
        this.children.delete(child);
        resolve({
          type: 'error',
          code: 'SETUP',
          message: err.code === 'ENOENT' ? 'The conversion engine was not found. Install Python 3.10 or newer, or reinstall the app.' : `The conversion engine could not start: ${err.message}`,
        });
      });
      child.on('close', (code) => {
        this.children.delete(child);
        if (log.trim() && final?.type !== 'result') console.error(log.trim());
        resolve(final ?? { type: 'error', code: 'CRASHED', message: `The conversion engine stopped unexpectedly (code ${code}). The file may be too large for this computer's memory.` });
      });
    });
    return { done, kill: () => killTree(child) };
  }

  killAll() {
    // Office is left to finish its step, or it would stay open invisibly.
    for (const child of this.children) if (!child.uninterruptible) killTree(child);
  }
}

class JobQueue {
  // convert(job, onProgress) starts the work and returns { done, kill }.
  constructor({ convert, onUpdate, onFinish, limit = MAX_RUNNING }) {
    this.limit = limit;
    this.convert = convert;
    this.onUpdate = onUpdate;
    this.onFinish = onFinish;
    this.waiting = [];
    this.running = new Map();
  }

  add(job) {
    if (this.running.has(job.id) || this.waiting.some((w) => w.id === job.id)) return;
    this.waiting.push(job);
    this.onUpdate({ id: job.id, status: 'queued' });
    this.next();
  }

  next() {
    while (this.running.size < this.limit) {
      // PowerPoint only ever runs once, so two .ppt files would disturb each other.
      const pptBusy = [...this.running.values()].some((r) => r.job.type === 'ppt');
      const index = this.waiting.findIndex((job) => !(pptBusy && job.type === 'ppt'));
      if (index < 0) return;
      const [job] = this.waiting.splice(index, 1);
      this.start(job).catch((err) => console.error(err));
    }
  }

  async start(job) {
    const state = { job, cancelled: false, uninterruptible: false, kill: () => {} };
    this.running.set(job.id, state);
    this.onUpdate({ id: job.id, status: 'running', message: 'Starting' });
    const startedAt = Date.now();
    let reply;
    try {
      const work = this.convert(job, (progress) => {
        state.uninterruptible = progress.uninterruptible;
        if (state.cancelled && !state.uninterruptible) state.kill();
        else if (!state.cancelled) this.onUpdate({ id: job.id, status: 'running', message: progress.message, done: progress.done, total: progress.total });
      });
      state.kill = work.kill;
      reply = await work.done;
    } catch (err) {
      reply = { type: 'error', code: 'UNEXPECTED', message: err.message };
    }
    try {
      await this.onFinish(job, state.cancelled ? { type: 'cancelled' } : reply, Date.now() - startedAt);
    } finally {
      this.running.delete(job.id);
      this.next();
    }
  }

  cancel(id) {
    const index = this.waiting.findIndex((job) => job.id === id);
    if (index >= 0) {
      this.waiting.splice(index, 1);
      this.onUpdate({ id, status: 'cancelled' });
      return;
    }
    const state = this.running.get(id);
    if (!state || state.cancelled) return;
    state.cancelled = true;
    this.onUpdate({ id, status: 'running', message: 'Cancelling' });
    // Office is left to finish its step, or it would stay open invisibly.
    if (!state.uninterruptible) state.kill();
  }

  shutdown() {
    this.waiting = [];
    for (const state of this.running.values()) state.cancelled = true;
  }
}

module.exports = { Backend, JobQueue, backendCommand, backendEnvironment };
