import { createHash, timingSafeEqual } from 'node:crypto';
import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthenticationProvider,
  AuthenticationRegistry,
} from '@nestjs/authentication';
import type { Env } from '../config/env.js';
import type { Principal } from './principal.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/**
 * The admin account: `Authorization: Bearer <ADMIN_API_KEY>`, compared in
 * constant time. Anything else is left to the next provider (API keys).
 */
@Injectable()
export class AdminKeyAuth extends AuthenticationProvider<Principal> {
  private readonly adminHash: Buffer;

  constructor(
    config: ConfigService<Env, true>,
    registry: AuthenticationRegistry,
  ) {
    super();
    this.adminHash = sha256(config.get('ADMIN_API_KEY'));
    registry.registerProvider(this, { order: 1 });
  }

  authenticate(context: ExecutionContext) {
    const header = this.header(context, 'authorization');
    const match = header?.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    if (!timingSafeEqual(sha256(match[1].trim()), this.adminHash)) return null;
    return {
      user: { id: 'admin', role: 'admin', name: 'admin' } satisfies Principal,
    };
  }

  challenge() {
    return 'Bearer realm="templater"';
  }
}
