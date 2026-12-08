#!/usr/bin/env node
/* Cross-platform helper for the Python AI service (macOS, Linux, Windows).
 *   node scripts/ai.mjs setup   create ai-service/.venv and install requirements
 *   node scripts/ai.mjs run     start FastAPI on http://127.0.0.1:8000
 *   node scripts/ai.mjs test    run pytest
 * Set AI_MODEL=clip (and install requirements-model.txt) for the pretrained CLIP model. */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'ai-service');
const win = process.platform === 'win32';
const venvPy = path.join(dir, '.venv', win ? 'Scripts' : 'bin', win ? 'python.exe' : 'python');
const cmd = process.argv[2];

// Pass AI_* settings from the project .env to the Python process (shell values win).
const envFile = path.join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(AI_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined && m[2] !== '') process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

/** Finds Python 3.10+. Checks versioned names and Homebrew / python.org paths, because on
 *  macOS "python3" is often Apple's Python 3.9 even after installing a newer one. */
function findPython() {
  const names = win ? ['py', 'python', 'python3'] : ['python3.12', 'python3.13', 'python3.11', 'python3.10', 'python3.14', 'python3', 'python'];
  const dirs = win ? [] : ['/opt/homebrew/bin', '/usr/local/bin', ...['3.13', '3.12', '3.11', '3.10'].map((v) => `/Library/Frameworks/Python.framework/Versions/${v}/bin`)];
  const candidates = [...names, ...dirs.flatMap((d) => ['python3.12', 'python3.13', 'python3.11', 'python3.10', 'python3.14', 'python3'].map((n) => path.join(d, n)))];
  for (const c of candidates) {
    if (c.includes('/') && !existsSync(c)) continue;
    const r = spawnSync(c, ['-c', 'import sys, venv; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' });
    if (r.status === 0) {
      const [maj, min] = r.stdout.trim().split('.').map(Number);
      if (maj === 3 && min >= 10) return c;
    }
  }
  return null;
}

/** True when the venv exists and has the packages the service needs. */
function venvReady() {
  if (!existsSync(venvPy)) return false;
  return spawnSync(venvPy, ['-c', 'import fastapi, uvicorn, cv2, numpy, multipart'], { stdio: 'ignore' }).status === 0;
}

function run(bin, args, opts = {}) {
  const r = spawnSync(bin, args, { stdio: 'inherit', cwd: dir, ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (cmd === 'setup') {
  const py = findPython();
  if (!py) {
    console.error('[ai] Python 3.10 or newer was not found. On macOS run:  brew install python@3.12   then:  npm run setup:ai');
    console.error('[ai] (The app still works without it: the backend has a built-in image analyser.)');
    process.exit(1);
  }
  console.log(`[ai] using ${py}`);
  if (existsSync(venvPy) && spawnSync(venvPy, ['-c', 'import sys; assert sys.version_info >= (3, 10)'], { stdio: 'ignore' }).status !== 0) {
    console.log('[ai] existing .venv uses an old Python; recreating it.');
    rmSync(path.join(dir, '.venv'), { recursive: true, force: true });
  }
  if (!existsSync(venvPy)) run(py, ['-m', 'venv', '.venv']);
  run(venvPy, ['-m', 'pip', 'install', '--upgrade', 'pip']);
  run(venvPy, ['-m', 'pip', 'install', '-r', 'requirements-dev.txt']);
  if (process.env.AI_MODEL === 'clip') run(venvPy, ['-m', 'pip', 'install', '-r', 'requirements-model.txt']);
  run(venvPy, ['-m', 'app.samples']);
  console.log('\nAI service ready. Start it with: npm run dev:ai');
} else if (cmd === 'run' || cmd === 'test') {
  if (!venvReady()) {
    console.log('[ai] Python AI service is not set up yet; setting it up now (one time)...');
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'setup'], { stdio: 'inherit' });
    if (r.status !== 0 || !venvReady()) {
      console.log('[ai] Could not set up the Python AI service (see the message above).');
      console.log('[ai] The app still works: the backend uses its built-in image analyser instead.');
      process.exit(cmd === 'test' ? 1 : 0);
    }
  }
  if (cmd === 'test') run(venvPy, ['-m', 'pytest']);
  else {
    const child = spawn(venvPy, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', process.env.AI_PORT || '8000'], { stdio: 'inherit', cwd: dir });
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
    child.on('exit', (c) => process.exit(c ?? 0));
  }
} else {
  console.log('Usage: node scripts/ai.mjs <setup|run|test>');
}
