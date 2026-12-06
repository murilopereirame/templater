import { Global, Module } from '@nestjs/common';
import { RedisClient } from './redis.client.js';

/** One shared Redis connection for the app's own keys (averages, rate limits). */
@Global()
@Module({ providers: [RedisClient], exports: [RedisClient] })
export class RedisModule {}
