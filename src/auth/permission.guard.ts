import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, type Permission } from './permissions.js';
import type { Principal } from './principal.js';

/** Marks a route (or controller) as needing a permission. */
export const RequirePermission = Reflector.createDecorator<Permission>();

/**
 * 403 unless the key has the permission named by `@RequirePermission`. Runs
 * after the global authentication guard, which has already answered 401.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride(RequirePermission, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!permission) return true;
    const user = context.switchToHttp().getRequest<{ user?: Principal }>().user;
    if (!can(user, permission)) {
      throw new ForbiddenException(
        `This key lacks the ${permission} permission`,
      );
    }
    return true;
  }
}
