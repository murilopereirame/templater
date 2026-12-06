import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { AdminOnlyGuard } from './admin-only.guard.js';

const contextFor = (user: unknown) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('AdminOnlyGuard', () => {
  const guard = new AdminOnlyGuard();

  it('lets the admin through', () => {
    expect(guard.canActivate(contextFor({ id: 'admin', role: 'admin' }))).toBe(
      true,
    );
  });

  it('refuses a client key with 403', () => {
    expect(() =>
      guard.canActivate(contextFor({ id: 'k1', role: 'client' })),
    ).toThrow(ForbiddenException);
  });
});
