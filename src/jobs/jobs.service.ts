import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import { Job, Queue } from 'bullmq';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Principal } from '../auth/principal.js';
import type { Env } from '../config/env.js';
import type { RenderRequest } from '../render/render.schemas.js';
import {
  AVERAGE_DURATION_KEY,
  DEFAULT_DURATION_MS,
  RENDER_QUEUE,
} from './jobs.constants.js';
import type { JobView, RenderJobData, RenderJobResult } from './jobs.types.js';
import { RedisClient } from '../redis/redis.client.js';
import { etaSeconds, remainingSeconds } from './eta.js';

type RenderJob = Job<RenderJobData, RenderJobResult>;

@Injectable()
export class JobsService {
  constructor(
    @InjectQueue(RENDER_QUEUE)
    private readonly queue: Queue<RenderJobData, RenderJobResult>,
    @InjectDisk('results') private readonly results: StorageDisk,
    private readonly config: ConfigService<Env, true>,
    private readonly redis: RedisClient,
  ) {}

  /** Queues a render and returns its status, with its jobId. */
  async enqueue(request: RenderRequest, owner: Principal): Promise<JobView> {
    if (
      (await this.queue.getWaitingCount()) >=
      this.config.get('RENDER_QUEUE_LIMIT')
    ) {
      throw new ServiceUnavailableException(
        'Render queue is full, retry later',
      );
    }
    const jobId = randomUUID();
    await this.queue.add(
      'render',
      {
        request,
        ownerId: owner.id,
        downloadToken: randomBytes(32).toString('base64url'),
      },
      {
        jobId,
        attempts: 1,
        // The cleanup job removes it after RESULT_TTL_SECONDS; these are a backstop.
        removeOnComplete: { age: this.config.get('RESULT_TTL_SECONDS') * 2 },
        removeOnFail: { age: this.config.get('RESULT_TTL_SECONDS') * 2 },
      },
    );
    return this.status(jobId, owner);
  }

  /** The job as its owner (or the admin) sees it; 404 for anyone else. */
  async status(jobId: string, viewer: Principal): Promise<JobView> {
    return this.view(await this.find(jobId, viewer));
  }

  /** The finished file, streamed from storage, for its owner or the admin. */
  async download(jobId: string, viewer: Principal) {
    return this.file(await this.find(jobId, viewer));
  }

  /**
   * The finished file for anyone holding the job's download link: no API key,
   * the secret in the link is the credential. 404 on any mismatch, so the
   * response doesn't tell a wrong secret from a missing job.
   */
  async downloadWithSecret(jobId: string, secret: string) {
    const job = (await Job.fromId(this.queue, jobId)) as RenderJob | undefined;
    if (
      !job?.data.downloadToken ||
      !sameSecret(job.data.downloadToken, secret)
    ) {
      throw new NotFoundException(`Job ${jobId} not found or expired`);
    }
    return this.file(job);
  }

  private async file(job: RenderJob) {
    const jobId = job.id!;
    const state = await job.getState();
    if (state !== 'completed' || !job.returnvalue) {
      throw new NotFoundException(`Job ${jobId} has no file (it is ${state})`);
    }
    const result = job.returnvalue;
    if (!(await this.results.exists(result.key))) {
      throw new NotFoundException(`The file for job ${jobId} has expired`);
    }
    const file = await this.results.get(result.key);
    return { ...result, body: file.body };
  }

  /** Status without an owner check, for sockets already checked on subscribe. */
  async viewById(jobId: string): Promise<JobView | null> {
    const job = (await Job.fromId(this.queue, jobId)) as RenderJob | undefined;
    return job ? this.view(job) : null;
  }

  /** The job, if `viewer` may see it; 404 otherwise. */
  async findForOwner(jobId: string, viewer: Principal) {
    return this.find(jobId, viewer);
  }

  async view(job: RenderJob): Promise<JobView> {
    const state = await job.getState();
    const base = {
      jobId: job.id!,
      token: job.id!,
      createdAt: new Date(job.timestamp).toISOString(),
      ...(job.processedOn && {
        startedAt: new Date(job.processedOn).toISOString(),
      }),
      ...(job.finishedOn && {
        finishedAt: new Date(job.finishedOn).toISOString(),
      }),
    };
    const averageMs = await this.averageMs();

    if (state === 'completed') {
      const r = job.returnvalue;
      return {
        ...base,
        status: 'completed',
        result: {
          downloadUrl: job.data.downloadToken
            ? `/jobs/${job.id}/download?token=${job.data.downloadToken}`
            : `/jobs/${job.id}/download`,
          filename: r.filename,
          contentType: r.contentType,
          size: r.size,
          expiresAt: r.expiresAt,
        },
      };
    }
    if (state === 'failed') {
      return { ...base, status: 'failed', error: job.failedReason };
    }
    if (state === 'active') {
      const elapsed = Date.now() - (job.processedOn ?? Date.now());
      return {
        ...base,
        status: 'processing',
        etaSeconds: remainingSeconds(averageMs, elapsed),
      };
    }
    // waiting, delayed, prioritized...
    const ahead = await this.jobsAhead(job);
    return {
      ...base,
      status: 'queued',
      position: ahead,
      etaSeconds: etaSeconds({
        ahead,
        capacity: await this.capacity(),
        averageMs,
      }),
    };
  }

  private async find(jobId: string, viewer: Principal): Promise<RenderJob> {
    const job = (await Job.fromId(this.queue, jobId)) as RenderJob | undefined;
    if (!job || (viewer.role !== 'admin' && job.data.ownerId !== viewer.id)) {
      throw new NotFoundException(`Job ${jobId} not found or expired`);
    }
    return job;
  }

  /** Jobs that entered the queue before this one and are still waiting. */
  private async jobsAhead(job: RenderJob): Promise<number> {
    const waiting = await this.queue.getWaiting(0, -1);
    return waiting.filter(
      (other) => other.id !== job.id && other.timestamp <= job.timestamp,
    ).length;
  }

  /** Renders that can run at once across every worker. */
  private async capacity(): Promise<number> {
    const workers = await this.queue.getWorkersCount();
    return Math.max(1, workers) * this.config.get('RENDER_CONCURRENCY');
  }

  private async averageMs(): Promise<number> {
    const value = await this.redis.get(AVERAGE_DURATION_KEY);
    return value ? Number(value) : DEFAULT_DURATION_MS;
  }
}

function sameSecret(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
