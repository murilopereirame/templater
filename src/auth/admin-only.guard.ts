import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Principal } from './principal.js';

/**
 * 403 unless the request is signed in as the admin account. Runs after the
 * global authentication guard, which has already answered 401 for no key.
 */
@Injectable()
export class AdminOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user?: Principal }>().user;
    if (user?.role !== 'admin') {
      throw new ForbiddenException('Admin key required');
    }
    return true;
  }
}
