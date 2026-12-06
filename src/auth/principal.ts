import type { Permission } from './permissions.js';

/** Who a request acts as: the admin account, or the holder of an API key. */
export interface Principal {
  /** `admin`, or the API key's public id. */
  id: string;
  role: 'admin' | 'client';
  name: string;
  /** A client key's extra permissions; the admin may do everything. */
  permissions: Permission[];
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: Principal;
  }
}
