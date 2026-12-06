import { readFileSync } from 'node:fs';

export const ADMIN = 'e2e-admin-key-'.padEnd(40, 'x');

/** Points the app at the local compose dependencies (see README). */
export function useTestEnv(overrides: Record<string, string> = {}) {
  const secret = (path: string) => readFileSync(path, 'utf8').trim();
  Object.assign(process.env, {
    ADMIN_API_KEY: ADMIN,
    DATABASE_PASSWORD:
      process.env.DATABASE_PASSWORD ?? secret('secrets/db_password.txt'),
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? 'templater',
    S3_SECRET_ACCESS_KEY:
      process.env.S3_SECRET_ACCESS_KEY ?? secret('secrets/s3_secret_key.txt'),
    ...overrides,
  });
}
