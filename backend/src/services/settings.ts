import type { Database } from '../db/database.js';
import { DEFAULT_PRIORITY_RULES, priorityRulesSchema, type PriorityRules } from './priority.js';
import { DEFAULT_RISK_THRESHOLDS, riskThresholdsSchema, type RiskThresholds } from './risk.js';

/** Configurable rules stored in app_settings, validated on read and write. */
export class SettingsService {
  private cache = new Map<string, unknown>();

  constructor(private db: Database) {}

  private async read<T>(key: string, fallback: T, parse: (v: unknown) => T): Promise<T> {
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const { rows } = await this.db.query<{ value: unknown }>('select value from app_settings where key = $1', [key]);
    let value = fallback;
    if (rows[0]) {
      try {
        value = parse(rows[0].value);
      } catch (err) {
        console.warn(`[settings] stored ${key} is invalid, using defaults:`, (err as Error).message);
      }
    }
    this.cache.set(key, value);
    return value;
  }

  private async write(key: string, value: unknown, userId: string | null) {
    await this.db.query(
      `insert into app_settings (key, value, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), userId],
    );
    this.cache.set(key, value);
  }

  priorityRules(): Promise<PriorityRules> {
    return this.read('priority_rules', DEFAULT_PRIORITY_RULES, (v) => priorityRulesSchema.parse(v));
  }

  async setPriorityRules(input: unknown, userId: string | null) {
    const value = priorityRulesSchema.parse(input);
    await this.write('priority_rules', value, userId);
    return value;
  }

  riskThresholds(): Promise<RiskThresholds> {
    return this.read('risk_thresholds', DEFAULT_RISK_THRESHOLDS, (v) => riskThresholdsSchema.parse(v));
  }

  async setRiskThresholds(input: unknown, userId: string | null) {
    const value = riskThresholdsSchema.parse(input);
    await this.write('risk_thresholds', value, userId);
    return value;
  }
}
