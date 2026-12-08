import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { NextFunction, Request, Response } from 'express';
import type { Database } from '../db/database.js';
import type { AppConfig } from '../config.js';
import { forbidden, HttpError, unauthorized } from '../utils/errors.js';

export const ROLES = ['admin', 'authority', 'relief_team', 'medical_team', 'public'] as const;
export type Role = (typeof ROLES)[number];
export const STAFF_ROLES: Role[] = ['admin', 'authority', 'relief_team', 'medical_team'];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  authority: 'Disaster Management Authority',
  relief_team: 'Relief Team',
  medical_team: 'Medical Team',
  public: 'Public User',
};

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  relief_team_id: string | null;
  phone: string | null;
  is_active: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const USER_COLUMNS = 'id, email, full_name, role, relief_team_id, phone, is_active';

/**
 * Two interchangeable modes:
 *  - "supabase": the frontend signs in with Supabase Auth; the backend verifies the
 *    access token with Supabase and loads the role from the users table.
 *  - "local":    no Supabase project configured; the backend hashes passwords with
 *    bcrypt and issues its own signed JWTs. Used for offline demos and tests.
 * In both modes the role always comes from the database, never from the token.
 */
export class AuthService {
  readonly mode: 'local' | 'supabase';
  private supabase?: SupabaseClient;
  private cache = new Map<string, { userId: string; email: string; name: string; expires: number }>();

  constructor(
    private db: Database,
    private config: Pick<AppConfig, 'authMode' | 'supabaseUrl' | 'supabaseAnonKey' | 'jwtSecret' | 'jwtExpiresIn' | 'adminEmails'>,
  ) {
    this.mode = config.authMode;
    if (this.mode === 'supabase') {
      this.supabase = createClient(config.supabaseUrl!, config.supabaseAnonKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    }
  }

  private async loadUser(id: string): Promise<AuthUser | undefined> {
    const { rows } = await this.db.query<AuthUser>(`select ${USER_COLUMNS} from users where id = $1`, [id]);
    return rows[0];
  }

  async authenticate(token: string): Promise<AuthUser> {
    let userId: string;
    if (this.mode === 'local') {
      try {
        const payload = jwt.verify(token, this.config.jwtSecret) as jwt.JwtPayload;
        userId = String(payload.sub);
      } catch {
        throw unauthorized('Your session has expired. Please sign in again.');
      }
    } else {
      userId = await this.verifySupabaseToken(token);
    }
    const user = await this.loadUser(userId);
    if (!user) throw unauthorized('Account not found.');
    if (!user.is_active) throw forbidden('This account has been deactivated. Contact an administrator.');
    return user;
  }

  private async verifySupabaseToken(token: string): Promise<string> {
    const key = createHash('sha256').update(token).digest('hex');
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.userId;

    const { data, error } = await this.supabase!.auth.getUser(token);
    if (error || !data.user) throw unauthorized('Your session has expired. Please sign in again.');
    const u = data.user;
    const email = (u.email ?? '').toLowerCase();
    const name = (u.user_metadata?.full_name as string | undefined) ?? email.split('@')[0] ?? 'User';
    this.cache.set(key, { userId: u.id, email, name, expires: Date.now() + 60_000 });

    // First sign-in: create the profile row (public role unless listed in ADMIN_EMAILS).
    const role: Role = this.config.adminEmails.includes(email) ? 'admin' : 'public';
    await this.db.query(
      `insert into users (id, email, full_name, role) values ($1, $2, $3, $4) on conflict (id) do nothing`,
      [u.id, email, name, role],
    );
    return u.id;
  }

  issueToken(user: Pick<AuthUser, 'id' | 'role'>) {
    return jwt.sign({ sub: user.id, role: user.role }, this.config.jwtSecret, {
      expiresIn: this.config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
    });
  }

  async login(email: string, password: string) {
    if (this.mode !== 'local') throw new HttpError(400, 'Sign in through Supabase Auth in this deployment.', 'wrong_auth_mode');
    const { rows } = await this.db.query<AuthUser & { password_hash: string | null }>(
      `select ${USER_COLUMNS}, password_hash from users where lower(email) = lower($1)`,
      [email],
    );
    const row = rows[0];
    // Always run bcrypt so response time does not reveal whether the email exists.
    const ok = await bcrypt.compare(password, row?.password_hash ?? '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
    if (!row || !row.password_hash || !ok) throw unauthorized('Incorrect email or password.');
    if (!row.is_active) throw forbidden('This account has been deactivated. Contact an administrator.');
    await this.db.query('update users set last_login_at = now() where id = $1', [row.id]);
    const { password_hash: _ignored, ...user } = row;
    return { token: this.issueToken(user), user };
  }

  async register(input: { email: string; password: string; full_name: string; phone?: string | null }, role: Role = 'public') {
    if (this.mode !== 'local') throw new HttpError(400, 'Register through Supabase Auth in this deployment.', 'wrong_auth_mode');
    const hash = await bcrypt.hash(input.password, 10);
    const { rows } = await this.db.query<AuthUser>(
      `insert into users (email, full_name, phone, role, password_hash) values (lower($1), $2, $3, $4, $5)
       returning ${USER_COLUMNS}`,
      [input.email, input.full_name, input.phone ?? null, role, hash],
    );
    return rows[0];
  }

  static hashPassword(password: string) {
    return bcrypt.hash(password, 10);
  }
}

// ---------------------------------------------------------------- middleware

export function authMiddleware(auth: AuthService, required = true) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return required ? next(unauthorized()) : next();
    try {
      req.user = await auth.authenticate(token);
      next();
    } catch (err) {
      next(required ? err : undefined);
    }
  };
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}

/** Central permission map so the frontend and backend agree on who can do what. */
export const PERMISSIONS = {
  manageUsers: ['admin'],
  createDisaster: ['admin', 'authority'],
  updateDisaster: ['admin', 'authority'],
  reportDisaster: ['admin', 'authority', 'relief_team', 'medical_team', 'public'],
  viewAssessments: ['admin', 'authority', 'relief_team', 'medical_team'],
  createAssessment: ['admin', 'authority', 'relief_team'],
  reviewAssessment: ['admin', 'authority'],
  viewVictims: ['admin', 'authority', 'relief_team', 'medical_team'],
  registerVictim: ['admin', 'authority', 'relief_team', 'medical_team'],
  updateVictim: ['admin', 'authority'],
  overridePriority: ['admin', 'authority', 'medical_team'],
  updateMedical: ['admin', 'medical_team'],
  viewInventory: ['admin', 'authority', 'relief_team'],
  manageInventory: ['admin'],
  createAllocation: ['admin', 'authority'],
  approveAllocation: ['admin', 'authority'],
  dispatch: ['admin', 'authority', 'relief_team'],
  updateDelivery: ['admin', 'relief_team'],
  postGps: ['admin', 'relief_team'],
  confirmDelivery: ['admin', 'authority', 'relief_team'],
  viewTracking: ['admin', 'authority', 'relief_team'],
  viewReports: ['admin', 'authority'],
  syncChain: ['admin'],
  manageSettings: ['admin'],
  viewTwin: ['admin', 'authority', 'relief_team'],
  runSimulation: ['admin', 'authority'],
} satisfies Record<string, Role[]>;

export const can = (role: Role, permission: keyof typeof PERMISSIONS) => (PERMISSIONS[permission] as Role[]).includes(role);
export const requirePermission = (permission: keyof typeof PERMISSIONS) => requireRole(...(PERMISSIONS[permission] as Role[]));
