import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import { Job, Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import { RenderPipeline } from '../render/render-pipeline.js';
import { movingAverage } from './eta.js';
import {
  AVERAGE_DURATION_KEY,
  CLEANUP_QUEUE,
  RENDER_QUEUE,
} from './jobs.constants.js';
import type {
  CleanupJobData,
  RenderJobData,
  RenderJobResult,
} from './jobs.types.js';
import { RedisClient } from '../redis/redis.client.js';

/**
 * Renders queued jobs, on every replica with RENDER_WORKER=true. The file goes
 * to the results disk and a cleanup job is scheduled RESULT_TTL_SECONDS later.
 */
@Processor(RENDER_QUEUE, { autorun: false })
export class RenderProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(RenderProcessor.name);

  constructor(
    private readonly pipeline: RenderPipeline,
    @InjectDisk('results') private readonly results: StorageDisk,
    @InjectQueue(CLEANUP_QUEUE) private readonly cleanup: Queue<CleanupJobData>,
    private readonly redis: RedisClient,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  onModuleInit() {
    if (!this.config.get('RENDER_WORKER')) return;
    // Same limit as the browser's own, so queued jobs aren't held by a worker
    // that can't start them yet.
    this.worker.concurrency = this.config.get('RENDER_CONCURRENCY');
    void this.worker.run();
  }

  async process(job: Job<RenderJobData>): Promise<RenderJobResult> {
    const started = Date.now();
    const file = await this.pipeline.run(job.data.request);
    await job.updateProgress(80);

    const key = `${job.id}.${file.extension}`;
    await this.results.put(key, file.body, {
      contentType: file.contentType,
      contentDisposition: `attachment; filename="${file.filename}"`,
    });
    const ttlMs = this.config.get('RESULT_TTL_SECONDS') * 1000;
    await this.scheduleCleanup(job.id!, key, ttlMs);
    await this.recordDuration(Date.now() - started);

    return {
      key,
      filename: file.filename,
      contentType: file.contentType,
      size: file.body.length,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    };
  }

  /** Failed jobs are forgotten after the same TTL. */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<RenderJobData> | undefined, error: Error) {
    if (!job?.id) return;
    this.logger.warn(`Job ${job.id} failed: ${error.message}`);
    await this.scheduleCleanup(
      job.id,
      undefined,
      this.config.get('RESULT_TTL_SECONDS') * 1000,
    ).catch((e: Error) =>
      this.logger.error(`Cannot schedule cleanup: ${e.message}`),
    );
  }

  private scheduleCleanup(
    token: string,
    key: string | undefined,
    delay: number,
  ) {
    return this.cleanup.add(
      'cleanup',
      { token, key },
      {
        jobId: `cleanup-${token}`,
        delay,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: { age: 86_400 },
      },
    );
  }

  private async recordDuration(ms: number) {
    const previous = await this.redis.get(AVERAGE_DURATION_KEY);
    const next = movingAverage(previous ? Number(previous) : null, ms);
    await this.redis.set(AVERAGE_DURATION_KEY, Math.round(next));
  }
}
