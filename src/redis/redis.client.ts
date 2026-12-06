import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { redisOptionsFromUrl } from './redis-options.js';

/** A plain Redis connection for the app's own keys (render averages). */
@Injectable()
export class RedisClient extends Redis implements OnApplicationShutdown {
  constructor(config: ConfigService<Env, true>) {
    super({
      ...redisOptionsFromUrl(config.get('REDIS_URL')),
      lazyConnect: false,
      maxRetriesPerRequest: 2,
    });
  }

  async onApplicationShutdown() {
    await this.quit().catch(() => undefined);
  }
}
