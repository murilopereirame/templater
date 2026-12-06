import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiKeyProvider, AuthenticationRegistry } from '@nestjs/authentication';
import { IsNull, Repository } from 'typeorm';
import { ApiKey } from '../database/entities.js';
import { PERMISSIONS, type Permission } from './permissions.js';
import type { Principal } from './principal.js';

/** Client keys: `Authorization: Bearer tpl_<id>_<secret>`. */
@Injectable()
export class ApiKeyAuth extends ApiKeyProvider<Principal> {
  constructor(
    @InjectRepository(ApiKey) private readonly keys: Repository<ApiKey>,
    registry: AuthenticationRegistry,
  ) {
    super({ prefix: 'tpl', realm: 'templater' });
    registry.registerProvider(this, { order: 2 });
  }

  protected async findKey(id: string) {
    const key = await this.keys.findOneBy({ id, revokedAt: IsNull() });
    if (!key) return null;
    return {
      hash: key.hash,
      expiresAt: key.expiresAt,
      user: {
        id: key.id,
        role: 'client',
        name: key.name,
        permissions: key.permissions.filter((p): p is Permission =>
          (PERMISSIONS as readonly string[]).includes(p),
        ),
      } satisfies Principal,
    };
  }
}
