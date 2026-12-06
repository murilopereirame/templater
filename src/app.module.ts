import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { ApiKeysModule } from './api-keys/api-keys.module.js';
import { AuthModule } from './auth/auth.module.js';
import { validateEnv } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { PanelModule } from './panel/panel.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TemplatesModule } from './templates/templates.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Optional APM. Sends nothing unless NODE_ENV=production and
    // OBSERVE_APP_KEY is set (`npx @nestjs/observe link`).
    ObserveModule.forRoot({
      enabled:
        process.env.NODE_ENV === 'production' && !!process.env.OBSERVE_APP_KEY,
      appKey: process.env.OBSERVE_APP_KEY ?? '',
      appSecret: process.env.OBSERVE_APP_SECRET ?? '',
      serviceId: 'templater',
      http: { ignore: ['/health', '/ready'] },
    }),
    // Reads .env (or the file named by ENV_FILE), then the environment.
    // Any variable can be given as <NAME>_FILE, for Docker secrets.
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: process.env.ENV_FILE ?? '.env',
      validate: validateEnv,
    }),
    DatabaseModule,
    StorageModule,
    RedisModule,
    AuthModule,
    RateLimitModule,
    HealthModule,
    ApiKeysModule,
    TemplatesModule,
    JobsModule,
    McpModule,
    PanelModule,
  ],
})
export class AppModule {}
