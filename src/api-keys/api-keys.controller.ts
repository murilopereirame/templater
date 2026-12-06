import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { z } from 'zod';
import { AdminOnlyGuard } from '../auth/admin-only.guard.js';
import { ApiKeyAuth } from '../auth/api-key.auth.js';
import { ApiKey } from '../database/entities.js';

const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(100),
  /** Days until the key stops working. Omit for a key that never expires. */
  expiresInDays: z.number().int().positive().max(3650).optional(),
});

const toView = (key: ApiKey) => ({
  id: key.id,
  name: key.name,
  createdAt: key.createdAt,
  expiresAt: key.expiresAt,
  revokedAt: key.revokedAt,
});

/** Managing client keys takes the admin key. */
@UseGuards(AdminOnlyGuard)
@Controller('api-keys')
export class ApiKeysController {
  constructor(
    private readonly apiKeyAuth: ApiKeyAuth,
    @InjectRepository(ApiKey) private readonly keys: Repository<ApiKey>,
  ) {}

  @Post()
  async create(
    @Body({ schema: createApiKeySchema })
    body: z.infer<typeof createApiKeySchema>,
  ) {
    const { key, id, hash } = this.apiKeyAuth.generate();
    const expiresAt = body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 86_400_000)
      : null;
    const saved = await this.keys.save(
      this.keys.create({ id, hash, name: body.name, expiresAt }),
    );
    // The only response that ever contains the whole key.
    return { ...toView(saved), key };
  }

  @Get()
  async list() {
    const keys = await this.keys.find({ order: { createdAt: 'DESC' } });
    return keys.map(toView);
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@Param('id') id: string) {
    const result = await this.keys.update(
      { id, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (!result.affected) throw new NotFoundException();
  }
}
