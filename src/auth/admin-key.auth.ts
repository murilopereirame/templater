import { createHash, timingSafeEqual } from 'node:crypto';
import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthenticationProvider,
  AuthenticationRegistry,
} from '@nestjs/authentication';
import type { Env } from '../config/env.js';
import { PERMISSIONS } from './permissions.js';
import type { Principal } from './principal.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/**
 * The admin account: `Authorization: Bearer <ADMIN_API_KEY>` (or socket.io
 * `auth.token`), compared in constant time. Anything else is left to the next provider (API keys).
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
    const token = this.token(context);
    if (!token) return null;
    if (!timingSafeEqual(sha256(token), this.adminHash)) return null;
    return {
      user: {
        id: 'admin',
        role: 'admin',
        name: 'admin',
        permissions: [...PERMISSIONS],
      } satisfies Principal,
    };
  }

  /** `Authorization: Bearer <key>`, or socket.io's `handshake.auth.token`. */
  private token(context: ExecutionContext): string | undefined {
    const header = this.header(context, 'authorization');
    if (header) return header.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
    if (context.getType() === 'ws') {
      const token = context.switchToWs().getClient<{
        handshake?: { auth?: { token?: unknown } };
      }>()?.handshake?.auth?.token;
      return typeof token === 'string' ? token : undefined;
    }
    return undefined;
  }

  challenge() {
    return 'Bearer realm="templater"';
  }
}
