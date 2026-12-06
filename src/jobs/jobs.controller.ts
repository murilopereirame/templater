import {
  Controller,
  Get,
  Param,
  Query,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import { JobsService } from './jobs.service.js';

const tokenSchema = z.uuid();
const secretSchema = z.string().min(1).max(128).optional();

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

  /**
   * With `?token=` (the link in the job's `downloadUrl`) no API key is needed:
   * the link itself is the credential. Without it, the owner's or admin's key.
   */
  @Get(':token/download')
  @Authenticate({ optional: true })
  async download(
    @Param('token', { schema: tokenSchema }) token: string,
    @Query('token', { schema: secretSchema }) secret: string | undefined,
    @CurrentUser() user: Principal | null,
  ) {
    let file;
    if (secret) file = await this.jobs.downloadWithSecret(token, secret);
    else if (user) file = await this.jobs.download(token, user);
    else
      throw new UnauthorizedException(
        'Use the downloadUrl from the job (it carries ?token=) or send your API key',
      );
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.size,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }
}
