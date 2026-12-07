import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Response } from 'express';
import { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import { RenderPipeline } from '../render/render-pipeline.js';
import {
  renderRequestSchema,
  type RenderRequest,
} from '../render/render.schemas.js';
import {
  RenderQuota,
  RenderQuotaExceeded,
} from '../rate-limit/render-quota.js';
import { JobsService } from './jobs.service.js';

const asyncSchema = z.stringbool().default(false);

@Controller('render')
export class RenderController {
  constructor(
    private readonly pipeline: RenderPipeline,
    private readonly jobs: JobsService,
    private readonly quota: RenderQuota,
  ) {}

  /**
   * Renders the template. By default answers with the file to download.
   * With `?async=true`, queues it and answers 202 with a jobId to follow it
   * at `/jobs/:jobId` or over the `/jobs` WebSocket.
   */
  @Post()
  @HttpCode(200)
  async render(
    @Body({ schema: renderRequestSchema }) body: RenderRequest,
    @Query('async', { schema: asyncSchema }) isAsync: boolean,
    @CurrentUser() user: Principal,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.quota.consume(user).catch((error: unknown) => {
      if (error instanceof RenderQuotaExceeded) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      throw error;
    });
    if (isAsync) {
      const job = await this.jobs.enqueue(body, user);
      res.status(HttpStatus.ACCEPTED).location(`/jobs/${job.jobId}`);
      return job;
    }
    const file = await this.pipeline.run(body);
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.body.length,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }
}
