import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { Contract, JsonRpcProvider, Network, Wallet, ZeroHash, type ContractTransactionReceipt } from 'ethers';
import type { Database, Queryable } from '../db/database.js';

/**
 * Blockchain audit trail.
 *
 * Every important resource movement is written to blockchain_transactions inside the
 * same database transaction as the business change, forming a local SHA-256 hash chain
 * (each record includes the previous record's hash). A background worker then anchors
 * pending records on the ReliefLedger smart contract in order. If the chain is offline
 * the records stay "pending" and are clearly shown as not yet anchored.
 *
 * Only non-sensitive data is hashed: resource/allocation codes, quantities, place names
 * and photo hashes. No victim names, contacts or photos ever leave the database.
 */

export const LEDGER_EVENTS = [
  'resource_created',
  'resource_allocated',
  'resource_dispatched',
  'vehicle_arrived',
  'resource_distributed',
  'delivery_confirmed',
] as const;
export type LedgerEventType = (typeof LEDGER_EVENTS)[number];
const EVENT_ENUM: Record<LedgerEventType, number> = {
  resource_created: 0,
  resource_allocated: 1,
  resource_dispatched: 2,
  vehicle_arrived: 3,
  resource_distributed: 4,
  delivery_confirmed: 5,
};

const ABI = [
  'function recordEvent(bytes32 resourceRef, bytes32 allocationRef, uint8 eventType, bytes32 dataHash, uint256 previousEventId) returns (uint256)',
  'function verify(uint256 id, bytes32 dataHash) view returns (bool)',
  'function getReliefEvent(uint256 id) view returns (tuple(uint256 id, bytes32 resourceRef, bytes32 allocationRef, uint8 eventType, bytes32 dataHash, uint256 previousEventId, uint64 timestamp, address recorder))',
  'function eventCount() view returns (uint256)',
  'function recorders(address) view returns (bool)',
  'event EventRecorded(uint256 indexed id, bytes32 indexed resourceRef, bytes32 indexed allocationRef, uint8 eventType, bytes32 dataHash, uint256 previousEventId, address recorder)',
];

/** Deterministic JSON: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export const sha256Hex = (data: string | Buffer) => '0x' + createHash('sha256').update(data).digest('hex');
export const refFor = (uuid: string | null | undefined) => (uuid ? sha256Hex(uuid) : ZeroHash);

export interface LedgerOptions {
  enabled: boolean;
  rpcUrl: string;
  privateKey: string;
  contractAddress?: string;
  deploymentFile: string;
  chainId?: number;
}

export type ChainState = 'disabled' | 'not_deployed' | 'offline' | 'contract_missing' | 'connected';

export interface ChainStatus {
  state: ChainState;
  message: string;
  rpcUrl: string;
  contractAddress: string | null;
  chainId: number | null;
  blockNumber: number | null;
  recorder: string | null;
  onChainEventCount: number | null;
  pending: number;
  failed: number;
  confirmed: number;
  chainResetDetected: boolean;
  checkedAt: string;
}

const NETWORK_ERROR_CODES = new Set(['NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT', 'ECONNREFUSED', 'UNKNOWN_ERROR']);

export class LedgerService {
  private provider?: JsonRpcProvider;
  private signer?: Wallet;
  private contract?: Contract;
  private address: string | null = null;
  private anchorQueue: Promise<unknown> = Promise.resolve();
  private lastStatus?: ChainStatus;

  constructor(
    private db: Database,
    private opts: LedgerOptions,
    private onChange: () => void = () => {},
  ) {}

  private deployment(): { address?: string; chainId?: number } {
    if (!existsSync(this.opts.deploymentFile)) return {};
    try {
      return JSON.parse(readFileSync(this.opts.deploymentFile, 'utf8'));
    } catch {
      return {};
    }
  }

  private resolveAddress(): string | null {
    return this.opts.contractAddress ?? this.deployment().address ?? null;
  }

  private connect(): Contract | null {
    if (!this.opts.enabled) return null;
    const address = this.resolveAddress();
    if (!address) return null;
    if (this.contract && this.address === address) return this.contract;
    this.disconnect();
    // staticNetwork: detect the chain once; never retry in the background (avoids
    // unhandled errors and log spam while the local node is stopped).
    const network = Network.from(this.opts.chainId ?? this.deployment().chainId ?? 31337);
    // cacheTimeout -1: never reuse a cached nonce between back-to-back transactions.
    this.provider = new JsonRpcProvider(this.opts.rpcUrl, network, { staticNetwork: network, batchMaxCount: 1, cacheTimeout: -1 });
    this.provider.pollingInterval = 500;
    // A plain Wallet (not NonceManager): the anchor queue sends one transaction at a
    // time and waits for its receipt, so nonces never collide.
    this.signer = new Wallet(this.opts.privateKey, this.provider);
    this.contract = new Contract(address, ABI, this.signer);
    this.address = address;
    return this.contract;
  }

  private disconnect() {
    try {
      this.provider?.destroy();
    } catch {
      /* already destroyed */
    }
    this.provider = undefined;
    this.signer = undefined;
    this.contract = undefined;
    this.address = null;
  }

  /** Writes a ledger record (pending) inside the caller's DB transaction. */
  async record(
    tx: Queryable,
    input: { resourceId: string; allocationId?: string | null; eventType: LedgerEventType; details: Record<string, unknown> },
  ) {
    // Serialise writers per resource so the hash chain never forks.
    await tx.query('select id from resources where id = $1 for update', [input.resourceId]);
    const prev = (
      await tx.query<any>(
        'select id, data_hash from blockchain_transactions where resource_id = $1 order by seq desc limit 1',
        [input.resourceId],
      )
    ).rows[0];

    const payload = {
      event_type: input.eventType,
      resource_ref: refFor(input.resourceId),
      allocation_ref: refFor(input.allocationId ?? null),
      recorded_at: new Date().toISOString(),
      prev_data_hash: prev?.data_hash ?? null,
      details: input.details,
    };
    const dataHash = sha256Hex(canonicalJson(payload));
    const seq = Number((await tx.query<any>(`select nextval(pg_get_serial_sequence('blockchain_transactions','seq')) as s`)).rows[0].s);
    const { rows } = await tx.query<any>(
      `insert into blockchain_transactions
         (seq, tx_label, resource_id, allocation_id, event_type, payload, data_hash, prev_tx_id, prev_data_hash, chain_status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending') returning *`,
      [seq, `BTX-${String(seq).padStart(6, '0')}`, input.resourceId, input.allocationId ?? null, input.eventType, JSON.stringify(payload), dataHash, prev?.id ?? null, prev?.data_hash ?? null],
    );
    return rows[0];
  }

  /** Schedule anchoring of pending records (serialised; safe to call often). */
  scheduleAnchor() {
    this.anchorQueue = this.anchorQueue.then(() => this.anchorPending().catch((e) => console.warn('[chain] anchor error:', e.message)));
    return this.anchorQueue;
  }

  private async anchorPending(limit = 100): Promise<{ anchored: number; reason?: string }> {
    const contract = this.connect();
    if (!contract) return { anchored: 0, reason: this.opts.enabled ? 'not_deployed' : 'disabled' };

    const { rows } = await this.db.query<any>(
      `select t.*, p.chain_event_id as prev_chain_event_id, p.chain_status as prev_chain_status
         from blockchain_transactions t
         left join blockchain_transactions p on p.id = t.prev_tx_id
        where t.chain_status = 'pending' order by t.seq limit $1`,
      [limit],
    );
    let anchored = 0;
    const blockedResources = new Set<string>();
    for (const row of rows) {
      if (blockedResources.has(row.resource_id)) continue;
      // Re-read prev status: it may have been anchored earlier in this loop.
      let prevChainId = 0;
      if (row.prev_tx_id) {
        const p = (await this.db.query<any>('select chain_event_id, chain_status from blockchain_transactions where id = $1', [row.prev_tx_id])).rows[0];
        if (!p || p.chain_status !== 'confirmed') {
          blockedResources.add(row.resource_id);
          await this.db.query(`update blockchain_transactions set last_error = $2 where id = $1`, [row.id, 'Waiting for the previous record of this resource to be anchored.']);
          continue;
        }
        prevChainId = Number(p.chain_event_id);
      }
      try {
        const sent = await contract.recordEvent(refFor(row.resource_id), refFor(row.allocation_id), EVENT_ENUM[row.event_type as LedgerEventType], row.data_hash, prevChainId);
        const receipt = (await sent.wait(1)) as ContractTransactionReceipt;
        const parsed = receipt.logs.map((l) => { try { return contract.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === 'EventRecorded');
        const chainEventId = parsed ? Number(parsed.args.id) : null;
        const network = await this.provider!.getNetwork();
        await this.db.query(
          `update blockchain_transactions set chain_status = 'confirmed', chain_event_id = $2, tx_hash = $3, block_number = $4,
             chain_id = $5, from_account = $6, contract_address = $7, last_error = null, anchored_at = now() where id = $1`,
          [row.id, chainEventId, receipt.hash, receipt.blockNumber, Number(network.chainId), receipt.from, this.address],
        );
        anchored++;
      } catch (err: any) {
        const code = err?.code ?? err?.error?.code;
        if (code === 'NONCE_EXPIRED' || code === 'REPLACEMENT_UNDERPRICED') {
          await this.db.query(`update blockchain_transactions set last_error = $2 where id = $1`, [row.id, 'Nonce conflict; will retry automatically.']);
          this.disconnect();
          return { anchored, reason: 'retry' };
        }
        if (NETWORK_ERROR_CODES.has(code) || /ECONNREFUSED|fetch failed|socket hang up|connect/i.test(err?.message ?? '')) {
          await this.db.query(`update blockchain_transactions set last_error = $2 where id = $1`, [row.id, 'Blockchain node unreachable; will retry automatically.']);
          this.disconnect(); // force a clean reconnect next time
          return { anchored, reason: 'offline' };
        }
        const reason = err?.revert?.name ?? err?.shortMessage ?? err?.message ?? 'unknown error';
        await this.db.query(`update blockchain_transactions set chain_status = 'failed', last_error = $2 where id = $1`, [row.id, String(reason).slice(0, 500)]);
        blockedResources.add(row.resource_id);
      }
    }
    if (anchored > 0) this.onChange();
    return { anchored };
  }

  async status(): Promise<ChainStatus> {
    const counts = (
      await this.db.query<any>(
        `select count(*) filter (where chain_status='pending')::int as pending,
                count(*) filter (where chain_status='failed')::int as failed,
                count(*) filter (where chain_status='confirmed')::int as confirmed,
                coalesce(max(chain_event_id) filter (where chain_status='confirmed'), 0)::int as max_event
           from blockchain_transactions`,
      )
    ).rows[0];
    const base = {
      rpcUrl: this.opts.rpcUrl,
      contractAddress: null as string | null,
      chainId: null as number | null,
      blockNumber: null as number | null,
      recorder: null as string | null,
      onChainEventCount: null as number | null,
      pending: counts.pending,
      failed: counts.failed,
      confirmed: counts.confirmed,
      chainResetDetected: false,
      checkedAt: new Date().toISOString(),
    };
    if (!this.opts.enabled) {
      return (this.lastStatus = { ...base, state: 'disabled', message: 'Blockchain anchoring is disabled (CHAIN_ENABLED=false). Records are kept in the local hash chain only.' });
    }
    const contract = this.connect();
    if (!contract) {
      return (this.lastStatus = { ...base, state: 'not_deployed', message: 'No ReliefLedger deployment found. Start the local chain and run "npm run chain:deploy".' });
    }
    base.contractAddress = this.address;
    try {
      const [network, blockNumber, code] = await Promise.all([
        this.provider!.getNetwork(),
        this.provider!.getBlockNumber(),
        this.provider!.getCode(this.address!),
      ]);
      base.chainId = Number(network.chainId);
      base.blockNumber = blockNumber;
      base.recorder = await this.signer!.getAddress();
      if (code === '0x') {
        return (this.lastStatus = { ...base, state: 'contract_missing', chainResetDetected: counts.confirmed > 0, message: 'The chain is running but the contract is not deployed on it (the local chain was probably restarted). Run "npm run chain:deploy" and then "npm run chain:reanchor".' });
      }
      base.onChainEventCount = Number(await contract.eventCount());
      base.chainResetDetected = base.onChainEventCount < counts.max_event;
      return (this.lastStatus = {
        ...base,
        state: 'connected',
        message: base.chainResetDetected
          ? 'Connected, but the chain has fewer events than the database expects (it was reset). Run "npm run chain:reanchor".'
          : 'Connected to ReliefLedger.',
      });
    } catch {
      this.disconnect();
      return (this.lastStatus = { ...base, state: 'offline', message: `Cannot reach the blockchain node at ${this.opts.rpcUrl}. Records stay pending and are anchored when it is back.` });
    }
  }

  cachedStatus() {
    return this.lastStatus;
  }

  /** Full verification of one record: local hash, chain link, and on-chain hash. */
  async verify(id: string) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const row = (
      await this.db.query<any>(`select * from blockchain_transactions where ${isUuid ? 'id = $1' : 'tx_label = $1'} limit 1`, [id])
    ).rows[0];
    if (!row) return null;

    const recomputed = sha256Hex(canonicalJson(row.payload));
    const hashMatches = recomputed === row.data_hash;
    let linkValid = true;
    let linkMessage = 'First record for this resource.';
    if (row.prev_tx_id) {
      const prev = (await this.db.query<any>('select data_hash, tx_label from blockchain_transactions where id = $1', [row.prev_tx_id])).rows[0];
      linkValid = !!prev && prev.data_hash === row.prev_data_hash && row.payload?.prev_data_hash === row.prev_data_hash;
      linkMessage = linkValid ? `Correctly linked to ${prev.tx_label}.` : 'Link to the previous record is broken.';
    }

    const onChain: { checked: boolean; matches: boolean | null; message: string; event?: Record<string, unknown> } = {
      checked: false,
      matches: null,
      message: row.chain_status === 'pending' ? 'Not yet anchored on the blockchain (local hash chain only).' : row.chain_status === 'failed' ? `Anchoring failed: ${row.last_error}` : '',
    };
    if (row.chain_status === 'confirmed') {
      const contract = this.connect();
      if (!contract) {
        onChain.message = 'Blockchain not configured, so the on-chain copy cannot be checked right now.';
      } else {
        try {
          const count = Number(await contract.eventCount());
          if (Number(row.chain_event_id) > count) {
            onChain.checked = true;
            onChain.matches = false;
            onChain.message = 'Event not found on the current chain (the local development chain was reset). Re-anchor to restore.';
          } else {
            const ok: boolean = await contract.verify(row.chain_event_id, row.data_hash);
            const ev = await contract.getReliefEvent(row.chain_event_id);
            const refOk = ev.resourceRef === refFor(row.resource_id) && Number(ev.eventType) === EVENT_ENUM[row.event_type as LedgerEventType];
            onChain.checked = true;
            onChain.matches = ok && refOk;
            onChain.message = ok && refOk ? 'On-chain hash matches the database record.' : 'On-chain data does NOT match the database record.';
            onChain.event = {
              id: Number(ev.id),
              dataHash: ev.dataHash,
              previousEventId: Number(ev.previousEventId),
              timestamp: new Date(Number(ev.timestamp) * 1000).toISOString(),
              recorder: ev.recorder,
            };
          }
        } catch {
          onChain.message = 'Blockchain node unreachable, so the on-chain copy cannot be checked right now.';
        }
      }
    }

    const verdict = !hashMatches || !linkValid || onChain.matches === false ? 'tampered_or_mismatch' : onChain.matches ? 'verified_on_chain' : 'verified_locally';
    return {
      transaction: row,
      checks: {
        recomputedHash: recomputed,
        hashMatches,
        linkValid,
        linkMessage,
        onChain,
      },
      verdict,
    };
  }

  /** After a local chain restart: mark everything pending so it is anchored again in order. */
  async resetForReanchor() {
    const { rowCount } = await this.db.query(
      `update blockchain_transactions set chain_status='pending', chain_event_id=null, tx_hash=null, block_number=null,
         chain_id=null, from_account=null, contract_address=null, anchored_at=null, last_error=null`,
    );
    this.disconnect();
    return rowCount;
  }
}
