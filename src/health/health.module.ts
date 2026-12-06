import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import {
  HealthController,
  RedisHealthIndicator,
  StorageHealthIndicator,
} from './health.controller.js';

@Module({
  imports: [TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 2000 })],
  controllers: [HealthController],
  providers: [StorageHealthIndicator, RedisHealthIndicator],
})
export class HealthModule {}
