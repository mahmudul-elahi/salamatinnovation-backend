import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Emitter } from '@socket.io/redis-emitter';
import { Redis } from 'ioredis';
import type { Env } from '../../config/env.schema.js';
import {
  REALTIME_REDIS_KEY,
  type RealtimeEventName,
  Rooms,
} from './realtime.constants.js';

/**
 * Pushes events to connected browsers, from any process: the API, or a
 * worker that has no socket server. It publishes through Redis, and every
 * API instance's socket server (RedisIoAdapter) delivers to its own sockets.
 *
 * Pushes are best effort: a person who is offline gets nothing, so anything
 * they must see is also stored (a notification row, a job's status).
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly redis: Redis;
  private readonly emitter: Emitter;

  constructor(config: ConfigService<Env, true>) {
    // Its own connection: no key prefix (the adapter listens on the plain
    // channel names), and publishing never waits behind other commands.
    this.redis = new Redis({
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
      password: config.get('REDIS_PASSWORD', { infer: true }),
      maxRetriesPerRequest: 3,
    });
    this.redis.on('error', (err) =>
      this.logger.error(`[REALTIME] Redis error: ${err.message}`),
    );
    this.emitter = new Emitter(this.redis, { key: REALTIME_REDIS_KEY });
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }

  /** To every socket of these people. */
  toUsers(userIds: string[], event: RealtimeEventName, data: unknown): void {
    if (userIds.length === 0) return;
    this.send(userIds.map(Rooms.user), event, data);
  }

  /** To everyone who works in the branch, all-branch users included. */
  toBranch(branchId: string, event: RealtimeEventName, data: unknown): void {
    this.send([Rooms.branch(branchId), Rooms.allBranches], event, data);
  }

  /** To everyone who may see the chat inbox. */
  toChatInbox(event: RealtimeEventName, data: unknown): void {
    this.send([Rooms.chatInbox], event, data);
  }

  /** Ends the sockets of these login sessions (signed out, revoked). */
  disconnectSessions(sessionIds: string[]): void {
    if (sessionIds.length === 0) return;
    this.guard(() =>
      this.emitter.in(sessionIds.map(Rooms.session)).disconnectSockets(true),
    );
  }

  /**
   * Ends every socket of these people, so they reconnect with their current
   * rights (role, branches or status changed).
   */
  disconnectUsers(userIds: string[]): void {
    if (userIds.length === 0) return;
    this.guard(() =>
      this.emitter.in(userIds.map(Rooms.user)).disconnectSockets(true),
    );
  }

  private send(rooms: string[], event: string, data: unknown): void {
    this.guard(() => this.emitter.to(rooms).emit(event, data));
  }

  /** A push that fails is logged, never thrown at the caller. */
  private guard(push: () => void): void {
    try {
      push();
    } catch (error) {
      this.logger.warn(
        `[REALTIME] Push failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
