import type { Database, Queryable } from '../db/database.js';
import type { Realtime } from './realtime.js';

export type NotificationType =
  | 'disaster_alert'
  | 'critical_victim'
  | 'allocation'
  | 'dispatch'
  | 'delay'
  | 'delivered'
  | 'low_stock'
  | 'weather_risk'
  | 'assessment'
  | 'system';

export interface NewNotification {
  type: NotificationType;
  severity?: 'info' | 'success' | 'warning' | 'critical';
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
  targetRoles?: string[] | null;
  targetUserId?: string | null;
}

export class NotificationService {
  constructor(
    private db: Database,
    private realtime: Realtime,
  ) {}

  async create(n: NewNotification, q: Queryable = this.db) {
    const { rows } = await q.query(
      `insert into notifications (type, severity, title, message, entity_type, entity_id, target_roles, target_user_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
      [n.type, n.severity ?? 'info', n.title, n.message, n.entityType ?? null, n.entityId ?? null, n.targetRoles ?? null, n.targetUserId ?? null],
    );
    const row = rows[0] as any;
    // Emit only when written outside a transaction; callers inside a transaction call emit() after commit.
    if (q === this.db) this.realtime.notification(row);
    return row;
  }

  emit(row: any) {
    this.realtime.notification(row);
  }

  /** Notifies once when a stock line drops to or below its low-stock threshold. */
  async checkLowStock(resourceId: string, previousQuantity: number) {
    const { rows } = await this.db.query<any>(
      `select r.*, w.name as warehouse_name from resources r join warehouses w on w.id = r.warehouse_id where r.id = $1`,
      [resourceId],
    );
    const r = rows[0];
    if (!r) return;
    if (r.quantity <= r.low_stock_threshold && previousQuantity > r.low_stock_threshold) {
      await this.create({
        type: 'low_stock',
        severity: r.quantity === 0 ? 'critical' : 'warning',
        title: `Low stock: ${r.name}`,
        message: `${r.name} at ${r.warehouse_name} is down to ${r.quantity} ${r.unit} (threshold ${r.low_stock_threshold}).`,
        entityType: 'resource',
        entityId: r.id,
        targetRoles: ['admin', 'authority'],
      });
    }
  }
}
