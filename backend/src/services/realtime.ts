import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { AuthUser } from '../auth/auth.js';

export type Entity =
  | 'disaster'
  | 'victim'
  | 'resource'
  | 'allocation'
  | 'vehicle'
  | 'assessment'
  | 'weather'
  | 'blockchain'
  | 'notification'
  | 'user'
  | 'facility'
  | 'settings'
  | 'twin';

export interface ChangeEvent {
  entity: Entity;
  action: 'created' | 'updated' | 'deleted';
  id?: string;
  at: string;
}

/**
 * Socket.IO wrapper. Clients authenticate with the same bearer token as the REST API
 * and are placed in rooms: "staff", "role:<role>" and "user:<id>".
 */
export class Realtime {
  private io?: Server;
  private listeners: ((e: ChangeEvent) => void)[] = [];

  /** In-process listeners (e.g. the digital twin) are told about every change, even without sockets. */
  onChange(fn: (e: ChangeEvent) => void) {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter((l) => l !== fn); };
  }

  private emitLocal(e: ChangeEvent) {
    for (const l of this.listeners) {
      try { l(e); } catch { /* listeners must not break requests */ }
    }
  }

  attach(server: HttpServer, corsOrigins: string[], authenticate: (token: string) => Promise<AuthUser>) {
    this.io = new Server(server, { cors: { origin: corsOrigins, credentials: true }, path: '/socket.io' });
    this.io.use(async (socket, next) => {
      try {
        const token = (socket.handshake.auth?.token as string | undefined) ?? '';
        if (!token) return next(new Error('unauthorized'));
        socket.data.user = await authenticate(token);
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
    this.io.on('connection', (socket) => {
      const user = socket.data.user as AuthUser;
      socket.join([`user:${user.id}`, `role:${user.role}`]);
      if (user.role !== 'public') socket.join('staff');
      socket.emit('ready', { userId: user.id, role: user.role, at: new Date().toISOString() });
    });
  }

  get connected() {
    return this.io ? this.io.engine.clientsCount : 0;
  }

  /** Tell clients that data changed so they refetch. Staff by default, plus optional extra rooms. */
  change(entity: Entity, action: ChangeEvent['action'], id?: string, extraRooms: string[] = []) {
    const evt: ChangeEvent = { entity, action, id, at: new Date().toISOString() };
    this.emitLocal(evt);
    if (!this.io) return;
    this.io.to(['staff', ...extraRooms]).emit('data:changed', evt);
  }

  /** Public-safe changes (disasters, facilities, weather) go to everyone. */
  broadcast(entity: Entity, action: ChangeEvent['action'], id?: string) {
    const evt: ChangeEvent = { entity, action, id, at: new Date().toISOString() };
    this.emitLocal(evt);
    if (!this.io) return;
    this.io.emit('data:changed', evt);
  }

  vehicleLocation(payload: Record<string, unknown>) {
    this.emitLocal({ entity: 'vehicle', action: 'updated', id: payload.vehicle_id as string | undefined, at: new Date().toISOString() });
    this.io?.to('staff').emit('vehicle:location', payload);
  }

  notification(n: { target_roles: string[] | null; target_user_id: string | null } & Record<string, unknown>) {
    if (!this.io) return;
    if (n.target_user_id) this.io.to(`user:${n.target_user_id}`).emit('notification:new', n);
    else if (n.target_roles?.length) this.io.to(n.target_roles.map((r) => `role:${r}`)).emit('notification:new', n);
    else this.io.to('staff').emit('notification:new', n);
  }

  close() {
    this.io?.close();
  }
}
