import type { DataSourceOptions } from 'typeorm';
import type { Env } from '../config/env.js';
import { ApiKey, Template } from './entities.js';
import { Initial1765040000000 } from './migrations/1765040000000-initial.js';
import { KeyPermissions1765100000000 } from './migrations/1765100000000-key-permissions.js';

export const entities = [Template, ApiKey];
export const migrations = [Initial1765040000000, KeyPermissions1765100000000];

export function dataSourceOptions(env: Env): DataSourceOptions {
  return {
    type: 'postgres',
    host: env.DATABASE_HOST,
    port: env.DATABASE_PORT,
    username: env.DATABASE_USER,
    password: env.DATABASE_PASSWORD,
    database: env.DATABASE_NAME,
    ssl: env.DATABASE_SSL,
    entities,
    migrations,
    // Migrations run once per release (`npm run migrate`, or the stack's
    // `migrate` service), never from every replica at boot.
    migrationsRun: false,
    synchronize: false,
  };
}
