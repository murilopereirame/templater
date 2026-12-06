import type { Principal } from './principal.js';

/**
 * What a client key may do beyond listing, reading and rendering templates.
 * The admin key may do everything.
 */
export const PERMISSIONS = ['templates:write'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export function can(principal: Principal | undefined, permission: Permission) {
  if (!principal) return false;
  return (
    principal.role === 'admin' || principal.permissions.includes(permission)
  );
}
