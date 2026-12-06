import { Controller, Get, Param, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import { JobsService } from './jobs.service.js';

const tokenSchema = z.uuid();

/** Async renders, visible to the key that queued them and to the admin. */
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get(':token')
  status(
    @Param('token', { schema: tokenSchema }) token: string,
    @CurrentUser() user: Principal,
  ) {
    return this.jobs.status(token, user);
  }

  @Get(':token/download')
  async download(
    @Param('token', { schema: tokenSchema }) token: string,
    @CurrentUser() user: Principal,
  ) {
    const file = await this.jobs.download(token, user);
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.size,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }
}
