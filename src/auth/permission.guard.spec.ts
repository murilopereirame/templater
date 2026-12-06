import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionGuard } from './permission.guard.js';
import type { Principal } from './principal.js';

const contextFor = (user?: Partial<Principal>) =>
  ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('PermissionGuard', () => {
  const getAllAndOverride = vi.fn();
  const guard = new PermissionGuard({
    getAllAndOverride,
  } as unknown as Reflector);

  beforeEach(() => {
    getAllAndOverride.mockReturnValue('templates:write');
  });

  it('lets the admin and keys with the permission through', () => {
    expect(
      guard.canActivate(contextFor({ role: 'admin', permissions: [] })),
    ).toBe(true);
    expect(
      guard.canActivate(
        contextFor({ role: 'client', permissions: ['templates:write'] }),
      ),
    ).toBe(true);
  });

  it('refuses other keys', () => {
    expect(() =>
      guard.canActivate(contextFor({ role: 'client', permissions: [] })),
    ).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextFor())).toThrow(ForbiddenException);
  });

  it('allows routes that name no permission', () => {
    getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(contextFor())).toBe(true);
  });
});
