import type { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import type { Env } from '../../config/env.schema.js';
import { REALTIME_REDIS_KEY } from './realtime.constants.js';

/**
 * Socket.IO with the Redis adapter, so an event sent by any process
 * (another API instance, a worker through RealtimeService) reaches sockets
 * connected to this one.
 *
 * WebSocket transport only: with no HTTP long-polling, a load balancer
 * needs no sticky sessions. Browsers allowed by CORS_ORIGINS may connect.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly clients: Redis[] = [];

  constructor(private readonly app: INestApplicationContext) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const config = this.app.get<ConfigService<Env, true>>(ConfigService);
    const server = super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      cors: {
        origin: config.get('CORS_ORIGINS', { infer: true }),
        credentials: true,
      },
    } as ServerOptions) as Server;

    const pub = new Redis({
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
      password: config.get('REDIS_PASSWORD', { infer: true }),
    });
    const sub = pub.duplicate();
    this.clients.push(pub, sub);
    server.adapter(createAdapter(pub, sub, { key: REALTIME_REDIS_KEY }));
    return server;
  }

  async close(server: Server): Promise<void> {
    await super.close(server);
    await Promise.all(
      this.clients.map((client) => client.quit().catch(() => undefined)),
    );
  }
}
