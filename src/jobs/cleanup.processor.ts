import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import { Job, Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import { CLEANUP_QUEUE, RENDER_QUEUE } from './jobs.constants.js';
import type { CleanupJobData } from './jobs.types.js';

/**
 * Deletes a result's file and forgets its job when its time is up. The jobs
 * are delayed BullMQ jobs, so they survive restarts and run on one replica.
 */
@Processor(CLEANUP_QUEUE, { autorun: false })
export class CleanupProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(CleanupProcessor.name);

  constructor(
    @InjectDisk('results') private readonly results: StorageDisk,
    @InjectQueue(RENDER_QUEUE) private readonly renders: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  onModuleInit() {
    if (this.config.get('RENDER_WORKER')) void this.worker.run();
  }

  async process(job: Job<CleanupJobData>) {
    const { token, key } = job.data;
    if (key) await this.results.delete(key);
    await this.renders.remove(token);
    this.logger.log(`Expired job ${token}`);
  }
}
