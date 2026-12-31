// Runs a Python script with the project's virtual environment: node scripts/python.cjs <script> [args]
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { backendCommand } = require('../electron/jobs.cjs');

const { command } = backendCommand({ packaged: false, projectRoot: path.join(__dirname, '..') });
const done = spawnSync(command, process.argv.slice(2), { stdio: 'inherit' });
if (done.error) console.error(`Python could not be started: ${done.error.message}. See README.md, "Development setup".`);
process.exit(done.status ?? 1);
