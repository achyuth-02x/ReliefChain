#!/usr/bin/env node
/* One-time setup: installs every package and prepares .env. Safe to re-run. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const step = (msg) => console.log(`\n\x1b[1;34m▶ ${msg}\x1b[0m`);
const run = (args, cwd = root) => {
  const r = spawnSync(npm, args, { stdio: 'inherit', cwd, shell: process.platform === 'win32' });
  if (r.status !== 0) { console.error(`\nFailed: npm ${args.join(' ')} (in ${path.relative(root, cwd) || '.'})`); process.exit(r.status ?? 1); }
};

const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 20 || (maj === 20 && min < 19)) {
  console.error(`Node.js 20.19+ is required (found ${process.versions.node}). On macOS: brew install node@22`);
  process.exit(1);
}

step('Preparing .env');
const envPath = path.join(root, '.env');
if (!existsSync(envPath)) {
  copyFileSync(path.join(root, '.env.example'), envPath);
  const text = readFileSync(envPath, 'utf8').replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${randomBytes(32).toString('hex')}`);
  writeFileSync(envPath, text);
  console.log('Created .env from .env.example with a random JWT_SECRET.');
} else console.log('.env already exists; leaving it unchanged.');

for (const [name, dir] of [['root tools', '.'], ['backend', 'backend'], ['frontend', 'frontend'], ['blockchain', 'blockchain']]) {
  step(`Installing ${name} dependencies`);
  run(existsSync(path.join(root, dir, 'package-lock.json')) ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'], path.join(root, dir));
}

step('Compiling the smart contract');
run(['run', 'compile'], path.join(root, 'blockchain'));

step('Setting up the Python AI service');
const ai = spawnSync(process.execPath, [path.join(root, 'scripts', 'ai.mjs'), 'setup'], { stdio: 'inherit' });
if (ai.status !== 0) console.warn('\n⚠ AI service setup failed. The rest of the app works; fix Python and run "npm run setup:ai" later.');

console.log('\n\x1b[1;32m✔ Setup complete.\x1b[0m  Start everything with:  npm run demo\n');
