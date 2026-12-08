#!/usr/bin/env node
/* Starts the full platform for a demonstration:
 *   1. local Hardhat blockchain + ReliefLedger deployment
 *   2. Python AI service (if set up)
 *   3. backend API (auto-migrates and seeds demo data on first run)
 *   4. frontend
 * Flags: --no-chain  --no-ai   Ctrl+C stops everything. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const args = new Set(process.argv.slice(2));
const children = [];
const colors = { chain: 33, ai: 32, api: 34, web: 35 };

function start(name, cmd, cmdArgs, cwd) {
  // Own process group (POSIX) so the whole tree (npm → sh → node) can be stopped together.
  const child = spawn(cmd, cmdArgs, { cwd, env: process.env, shell: process.platform === 'win32', detached: process.platform !== 'win32' });
  const prefix = `\x1b[${colors[name]}m[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => console.log(`${prefix}exited (${code})`));
  children.push(child);
  return child;
}

const waitForPort = (port, timeoutMs = 60_000) =>
  new Promise((resolve) => {
    const t0 = Date.now();
    const tryOnce = () => {
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => { s.destroy(); Date.now() - t0 > timeoutMs ? resolve(false) : setTimeout(tryOnce, 500); });
    };
    tryOnce();
  });

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else process.kill(-child.pid, 'SIGTERM');
  } catch {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
}
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping all services…');
  for (const c of children) killTree(c);
  setTimeout(() => process.exit(0), 1500);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);
process.on('exit', () => { for (const c of children) killTree(c); });

if (!existsSync(path.join(root, 'backend', 'node_modules'))) {
  console.error('Dependencies are not installed. Run "npm run setup" first.');
  process.exit(1);
}

if (!args.has('--no-chain')) {
  start('chain', npm, ['run', 'node'], path.join(root, 'blockchain'));
  if (await waitForPort(8545)) {
    await new Promise((resolve) => start('chain', npm, ['run', 'deploy:local'], path.join(root, 'blockchain')).on('exit', resolve));
    // A fresh local chain is empty: re-anchor any audit records already in the database, in order.
    await new Promise((resolve) => start('chain', npm, ['run', 'chain:reanchor', '--silent'], path.join(root, 'backend')).on('exit', resolve));
  } else console.warn('[chain] node did not start; the app continues with the local hash chain only.');
}
if (!args.has('--no-ai')) start('ai', process.execPath, [path.join(root, 'scripts', 'ai.mjs'), 'run'], root);
start('api', npm, ['run', 'dev'], path.join(root, 'backend'));
await waitForPort(Number(process.env.PORT || 4000), 90_000);
start('web', npm, ['run', 'dev'], path.join(root, 'frontend'));
await waitForPort(5173, 60_000);
console.log('\n\x1b[1;32m  ReliefChain is running →  http://localhost:5173\x1b[0m');
console.log('  Demo login: admin@relief.demo / Demo@1234  (more accounts on the login page)');
console.log('  Press Ctrl+C to stop everything.\n');
