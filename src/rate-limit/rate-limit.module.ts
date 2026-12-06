import { ExecutionContext, Global, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Principal } from '../auth/principal.js';
import type { Env } from '../config/env.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { RenderQuota } from './render-quota.js';
import { ThrottlerStorageModule } from './throttler-storage.module.js';

/**
 * HTTP requests only. MCP tool calls run guards again inside POST /mcp, which
 * was already counted, and WebSocket messages are cheap status reads.
 */
@Injectable()
class HttpThrottlerGuard extends ThrottlerGuard {
  protected async shouldSkip(context: ExecutionContext) {
    return context.getType() !== 'http';
  }
}

/**
 * Imported after AuthModule: global guards run in module order, so the
 * request's key is known and each key gets its own budget, shared by every
 * replica through Redis. The admin key is not limited.
 */
@Global()
@Module({
  imports: [
    ThrottlerStorageModule,
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerStorageModule],
      inject: [ConfigService, RedisThrottlerStorage],
      useFactory: (
        config: ConfigService<Env, true>,
        storage: RedisThrottlerStorage,
      ) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: config.get('RATE_LIMIT_PER_MINUTE'),
          },
        ],
        storage,
        getTracker: (req: { user?: Principal; ip?: string }) =>
          req.user ? `key:${req.user.id}` : `ip:${req.ip}`,
        // One budget per key across all routes.
        generateKey: (_context, tracker, name) => `${name}:${tracker}`,
        skipIf: (context) =>
          context.switchToHttp().getRequest<{ user?: Principal }>().user
            ?.role === 'admin',
      }),
    }),
  ],
  providers: [
    { provide: APP_GUARD, useClass: HttpThrottlerGuard },
    RenderQuota,
  ],
  exports: [RenderQuota],
})
export class RateLimitModule {}
