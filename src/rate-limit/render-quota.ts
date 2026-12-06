import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Principal } from '../auth/principal.js';
import type { Env } from '../config/env.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

export class RenderQuotaExceeded extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      `Render limit reached, retry in ${retryAfterSeconds}s`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Renders per minute per key, counted the same whether they come from
 * POST /render (sync or async) or the MCP render tool. The admin is exempt.
 */
@Injectable()
export class RenderQuota {
  constructor(
    private readonly storage: RedisThrottlerStorage,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async consume(principal: Principal) {
    if (principal.role === 'admin') return;
    const limit = this.config.get('RENDER_RATE_LIMIT_PER_MINUTE');
    const record = await this.storage.increment(
      principal.id,
      60_000,
      limit,
      0,
      'render',
    );
    if (record.isBlocked) {
      throw new RenderQuotaExceeded(
        record.timeToBlockExpire || record.timeToExpire,
      );
    }
  }
}
