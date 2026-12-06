import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { z } from 'zod';
import { AdminOnlyGuard } from '../auth/admin-only.guard.js';
import { ApiKeyAuth } from '../auth/api-key.auth.js';
import { PERMISSIONS } from '../auth/permissions.js';
import { ApiKey } from '../database/entities.js';

const name = z.string().trim().min(1).max(100);

/** Extra rights for the key (`templates:write`); none by default. */
const permissions = z
  .array(z.enum(PERMISSIONS))
  .transform((list) => [...new Set(list)])
  .default([]);

/** A time in the future, as ISO 8601 (`2027-01-31T23:59:59Z`) or a date. */
const futureDate = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()])
  .transform((value) => new Date(value))
  .refine((date) => date.getTime() > Date.now(), 'must be in the future');

const createApiKeySchema = z
  .object({
    name,
    /** Days until the key stops working. */
    expiresInDays: z.number().int().positive().max(3650).optional(),
    /** When the key stops working. Omit both for a key that never expires. */
    expiresAt: futureDate.optional(),
    permissions,
  })
  .refine((body) => !(body.expiresInDays && body.expiresAt), {
    message: 'give expiresInDays or expiresAt, not both',
  });

const updateApiKeySchema = z
  .object({
    name,
    /** A new expiry, or null for a key that never expires. */
    expiresAt: futureDate.nullable(),
    /** Replaces the key's permissions. */
    permissions: permissions.unwrap(),
  })
  .partial()
  .refine(
    (body) =>
      body.name !== undefined ||
      body.expiresAt !== undefined ||
      body.permissions !== undefined,
    { message: 'give name, expiresAt or permissions' },
  );

const toView = (key: ApiKey) => ({
  id: key.id,
  name: key.name,
  createdAt: key.createdAt,
  expiresAt: key.expiresAt,
  revokedAt: key.revokedAt,
  permissions: key.permissions,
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
      : (body.expiresAt ?? null);
    const saved = await this.keys.save(
      this.keys.create({
        id,
        hash,
        name: body.name,
        expiresAt,
        permissions: body.permissions,
      }),
    );
    // The only response that ever contains the whole key.
    return { ...toView(saved), key };
  }

  @Get()
  async list() {
    const keys = await this.keys.find({ order: { createdAt: 'DESC' } });
    return keys.map(toView);
  }

  /** Renames a key or changes when it expires. Revoked keys stay revoked. */
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body({ schema: updateApiKeySchema })
    body: z.infer<typeof updateApiKeySchema>,
  ) {
    const key = await this.keys.findOneBy({ id });
    if (!key) throw new NotFoundException();
    if (key.revokedAt) {
      throw new ConflictException('This key is revoked and cannot change');
    }
    if (body.name !== undefined) key.name = body.name;
    if (body.expiresAt !== undefined) key.expiresAt = body.expiresAt;
    if (body.permissions !== undefined) key.permissions = body.permissions;
    return toView(await this.keys.save(key));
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
