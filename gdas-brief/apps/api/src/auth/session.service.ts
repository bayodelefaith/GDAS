import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module';

/** Steps a session must still complete before it is fully active. */
export type PendingStep = 'TWO_FACTOR_VERIFY' | 'TWO_FACTOR_ENROL' | 'PASSWORD_CHANGE';

export interface SessionData {
  userId: string;
  createdAt: number;
  lastSeenAt: number;
  idleSeconds: number;
  absoluteSeconds: number;
  pending: PendingStep[];
  /** POS screen lock: only unlock, logout and /auth/me work until the PIN is entered. */
  locked: boolean;
  ip?: string;
  userAgent?: string;
}

const SESS = (id: string) => `gdas:sess:${id}`;
const USER_SESS = (userId: string) => `gdas:usess:${userId}`;
/**
 * Writes the session only if it still is what the caller read. A request that was running while the session was signed out,
 * locked or changed must not put the old copy back.
 */
const SAVE_IF_UNCHANGED = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
end
return false`;
/** Half-signed-in sessions (password ok, 2FA still to do) live for 10 minutes only. */
const PENDING_TTL_SECONDS = 600;

@Injectable()
export class SessionService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async create(
    userId: string,
    opts: {
      idleSeconds: number;
      absoluteSeconds: number;
      pending?: PendingStep[];
      ip?: string;
      userAgent?: string;
    },
  ): Promise<{ id: string; data: SessionData }> {
    const id = randomBytes(32).toString('base64url');
    const now = Date.now();
    const data: SessionData = {
      userId,
      createdAt: now,
      lastSeenAt: now,
      idleSeconds: opts.idleSeconds,
      absoluteSeconds: opts.absoluteSeconds,
      pending: opts.pending ?? [],
      locked: false,
      ip: opts.ip,
      userAgent: opts.userAgent,
    };
    await this.redis.set(SESS(id), JSON.stringify(data), 'EX', this.ttl(data));
    await this.redis.sadd(USER_SESS(userId), id);
    await this.redis.expire(USER_SESS(userId), opts.absoluteSeconds);
    return { id, data };
  }

  /** Returns the session, or null when missing, idle-expired or past its absolute lifetime. */
  async get(id: string): Promise<SessionData | null> {
    const raw = await this.redis.get(SESS(id));
    if (!raw) return null;
    const data = JSON.parse(raw) as SessionData;
    const now = Date.now();
    if (
      now - data.createdAt > data.absoluteSeconds * 1000 ||
      now - data.lastSeenAt > data.idleSeconds * 1000
    ) {
      await this.destroy(id, data.userId);
      return null;
    }
    return data;
  }

  /**
   * Slides the idle window. Called on every authenticated request with the session exactly as `get` returned it. When it has
   * changed since, nothing is written: another request has just slid the window, or the session has ended or been locked.
   */
  async touch(id: string, data: SessionData): Promise<void> {
    const asRead = JSON.stringify(data);
    data.lastSeenAt = Date.now();
    await this.redis.eval(
      SAVE_IF_UNCHANGED,
      1,
      SESS(id),
      asRead,
      JSON.stringify(data),
      this.ttl(data),
    );
  }

  /** Changes a session that is still there (locked, unlocked, a sign-in step done). One that has ended stays ended. */
  async save(id: string, data: SessionData): Promise<void> {
    await this.redis.set(SESS(id), JSON.stringify(data), 'EX', this.ttl(data), 'XX');
  }

  private ttl(data: SessionData): number {
    const remainingAbsolute = Math.max(
      1,
      data.absoluteSeconds - Math.floor((Date.now() - data.createdAt) / 1000),
    );
    return data.pending.length > 0
      ? Math.min(PENDING_TTL_SECONDS, remainingAbsolute)
      : Math.min(data.idleSeconds, remainingAbsolute);
  }

  async destroy(id: string, userId?: string): Promise<void> {
    await this.redis.del(SESS(id));
    if (userId) await this.redis.srem(USER_SESS(userId), id);
  }

  /**
   * A user's live sessions, newest use first. Each is named by `ref`, a one-way hash of its id: the id itself is the
   * sign-in secret and never leaves the server.
   */
  async listForUser(userId: string): Promise<(SessionData & { id: string; ref: string })[]> {
    const ids = await this.redis.smembers(USER_SESS(userId));
    const live: (SessionData & { id: string; ref: string })[] = [];
    for (const id of ids) {
      const data = await this.get(id);
      if (data && data.pending.length === 0) live.push({ ...data, id, ref: sessionRef(id) });
      else if (!data) await this.redis.srem(USER_SESS(userId), id);
    }
    return live.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  /** Revokes every session of a user: deactivation, password reset, 2FA reset. `exceptId` keeps the caller signed in. */
  async destroyAllForUser(userId: string, exceptId?: string): Promise<void> {
    const ids = await this.redis.smembers(USER_SESS(userId));
    const doomed = ids.filter((i) => i !== exceptId);
    if (doomed.length > 0) {
      await this.redis.del(...doomed.map(SESS));
      await this.redis.srem(USER_SESS(userId), ...doomed);
    }
  }
}

/** The public name of a session: enough to tell sessions apart, useless to sign in with. */
export const sessionRef = (id: string): string =>
  createHash('sha256').update(id).digest('hex').slice(0, 16);
