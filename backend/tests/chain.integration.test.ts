import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT_ROOT } from '../src/config.js';
import { createTestApp, type TestApp } from './helpers.js';

/**
 * Starts a throwaway Hardhat node, deploys ReliefLedger and checks real anchoring.
 * Skipped automatically when the blockchain/ dependencies are not installed.
 */
const chainDir = path.join(PROJECT_ROOT, 'blockchain');
const hasHardhat = existsSync(path.join(chainDir, 'node_modules', 'hardhat'));
const PORT = 8599;
const RPC = `http://127.0.0.1:${PORT}`;

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<string>((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: chainDir, env: { ...process.env, ...env } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(out))));
  });
}

/** npx starts hardhat as a child process, so stop the whole process group. */
function stopNode(node?: ChildProcess) {
  if (!node?.pid) return;
  try { process.kill(-node.pid, 'SIGTERM'); } catch { node.kill(); }
}

async function startNode(): Promise<ChildProcess> {
  const node = spawn('npx', ['hardhat', 'node', '--port', String(PORT)], { cwd: chainDir, env: process.env, detached: true });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('hardhat node did not start')), 60_000);
    node.stdout!.on('data', (d) => {
      if (String(d).includes('Started HTTP')) { clearTimeout(timer); resolve(); }
    });
  });
  return node;
}

describe.skipIf(!hasHardhat)('blockchain anchoring (Hardhat local node)', () => {
  let node: ChildProcess;
  let t: TestApp;
  let deploymentFile: string;

  beforeAll(async () => {
    node = await startNode();
    const outDir = mkdtempSync(path.join(tmpdir(), 'relief-chain-'));
    await run('npx', ['hardhat', 'run', 'scripts/deploy.js', '--network', 'localhost'], { CHAIN_RPC_URL: RPC });
    // deploy.js writes deployments/localhost.json; read its address.
    const info = JSON.parse((await import('node:fs')).readFileSync(path.join(chainDir, 'deployments', 'localhost.json'), 'utf8'));
    deploymentFile = path.join(outDir, 'deployment.json');
    (await import('node:fs')).writeFileSync(deploymentFile, JSON.stringify(info));
    t = await createTestApp({ overrides: { chainEnabled: true, chainRpcUrl: RPC, chainDeploymentFile: deploymentFile, chainContractAddress: info.address } });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
    stopNode(node);
  });

  it('anchors every seeded audit record on-chain in order', async () => {
    await t.ctx.ledger.scheduleAnchor();
    const status = await t.ctx.ledger.status();
    expect(status.state).toBe('connected');
    expect(status.pending).toBe(0);
    expect(status.failed).toBe(0);
    expect(status.confirmed).toBeGreaterThan(20);
    expect(status.onChainEventCount).toBe(status.confirmed);
  });

  it('verifies a record against the contract and detects tampering', async () => {
    const { rows } = await t.ctx.db.query<any>(`select id from blockchain_transactions where event_type = 'delivery_confirmed' limit 1`);
    const ok = await t.ctx.ledger.verify(rows[0].id);
    expect(ok!.verdict).toBe('verified_on_chain');
    expect(ok!.checks.onChain.event!.recorder).toMatch(/^0x/);
    // Change the hash stored in the database: the on-chain copy no longer matches.
    await t.ctx.db.query(`update blockchain_transactions set data_hash = '0x' || repeat('ab', 32) where id = $1`, [rows[0].id]);
    const bad = await t.ctx.ledger.verify(rows[0].id);
    expect(bad!.checks.onChain.matches).toBe(false);
    expect(bad!.verdict).toBe('tampered_or_mismatch');
  });

  it('new workflow steps are anchored with real transaction hashes', async () => {
    const res = await t.api('authority').get('/api/allocations');
    const pending = res.body.allocations.find((a: any) => a.approval_status === 'pending');
    await t.api('authority').post(`/api/allocations/${pending.id}/approve`).send({});
    await t.ctx.ledger.scheduleAnchor();
    const tx = await t.api('admin').get(`/api/blockchain/transactions?allocation_id=${pending.id}`);
    expect(tx.body.transactions[0].chain_status).toBe('confirmed');
    expect(tx.body.transactions[0].tx_hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(tx.body.transactions[0].block_number).toBeGreaterThan(0);
  });

  it('keeps records pending while the node is down and anchors them after it returns', async () => {
    stopNode(node);
    await new Promise((r) => setTimeout(r, 1500));
    const vehicles = (await t.api('admin').get('/api/vehicles')).body.vehicles;
    const allocs = (await t.api('admin').get('/api/allocations?status=allocated')).body.allocations;
    const ready = allocs.find((a: any) => a.approval_status === 'approved');
    const v = vehicles.find((x: any) => x.id === ready.vehicle_id);
    const d = await t.api('relief_odisha').post(`/api/allocations/${ready.id}/dispatch`).send({ vehicle_id: v.id });
    expect(d.status).toBe(200); // the business operation never depends on the chain
    await t.ctx.ledger.scheduleAnchor();
    const offline = await t.ctx.ledger.status();
    expect(offline.state).toBe('offline');
    expect(offline.pending).toBeGreaterThan(0);

    // A fresh node has an empty chain: redeploy and re-anchor everything in order.
    node = await startNode();
    await run('npx', ['hardhat', 'run', 'scripts/deploy.js', '--network', 'localhost'], { CHAIN_RPC_URL: RPC });
    await t.ctx.ledger.resetForReanchor();
    // Undo the tampering from the earlier test so every record anchors cleanly.
    const { canonicalJson, sha256Hex } = await import('../src/services/ledger.js');
    const rows = (await t.ctx.db.query<any>('select id, payload from blockchain_transactions')).rows;
    for (const r of rows) await t.ctx.db.query('update blockchain_transactions set data_hash = $2 where id = $1', [r.id, sha256Hex(canonicalJson(r.payload))]);
    await t.ctx.ledger.scheduleAnchor();
    const after = await t.ctx.ledger.status();
    expect(after.state).toBe('connected');
    expect(after.pending).toBe(0);
    expect(after.failed).toBe(0);
  }, 120_000);
});
