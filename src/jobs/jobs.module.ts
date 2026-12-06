import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { RenderModule } from '../render/render.module.js';
import { CleanupProcessor } from './cleanup.processor.js';
import { JobEventsListener } from './job-events.listener.js';
import { CLEANUP_QUEUE, RENDER_QUEUE } from './jobs.constants.js';
import { JobsController } from './jobs.controller.js';
import { JobsGateway } from './jobs.gateway.js';
import { JobsService } from './jobs.service.js';
import { redisOptionsFromUrl } from './redis-options.js';
import { RedisClient } from './redis.provider.js';
import { RenderController } from './render.controller.js';
import { RenderProcessor } from './render.processor.js';

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: redisOptionsFromUrl(config.get('REDIS_URL')),
        prefix: 'templater',
      }),
    }),
    BullModule.registerQueue({ name: RENDER_QUEUE }, { name: CLEANUP_QUEUE }),
    RenderModule,
  ],
  controllers: [RenderController, JobsController],
  providers: [
    RedisClient,
    JobsService,
    JobsGateway,
    JobEventsListener,
    RenderProcessor,
    CleanupProcessor,
  ],
  exports: [RedisClient],
})
export class JobsModule {}
