import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * Every variable can also be given as `<NAME>_FILE`: a path whose contents
 * become the value. This is how Docker Swarm secrets (mounted under
 * /run/secrets) and other file-based secret stores reach the app. A variable
 * set directly wins over its `_FILE` form. Only `names` are resolved, so
 * unrelated `*_FILE` variables in the environment are left alone.
 */
export function resolveFileVariables(
  env: Record<string, unknown>,
  names: ReadonlySet<string>,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...env };
  for (const [key, value] of Object.entries(env)) {
    if (!key.endsWith('_FILE') || typeof value !== 'string' || !value) {
      continue;
    }
    const name = key.slice(0, -'_FILE'.length);
    if (!names.has(name)) continue;
    if (resolved[name] !== undefined && resolved[name] !== '') continue;
    try {
      // Only the line breaks `echo` or an editor adds at the end: spaces and
      // every other character are part of the secret.
      resolved[name] = read(value).replace(/[\r\n]+$/, '');
    } catch (error) {
      throw new Error(
        `${key}: cannot read ${value} (${(error as Error).message})`,
      );
    }
  }
  return resolved;
}

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  /** The admin account's key. Manages API keys (and later, templates). */
  ADMIN_API_KEY: z
    .string()
    .min(32, 'use at least 32 characters (e.g. `openssl rand -hex 32`)'),

  DATABASE_HOST: z.string().default('localhost'),
  DATABASE_PORT: z.coerce.number().int().positive().default(5432),
  DATABASE_USER: z.string().default('templater'),
  DATABASE_PASSWORD: z.string(),
  DATABASE_NAME: z.string().default('templater'),
  DATABASE_SSL: bool.default(false),
  /** Apply pending migrations when the app starts (replicas take turns). */
  DATABASE_MIGRATE_ON_START: bool.default(true),

  REDIS_URL: z.string().default('redis://localhost:6379'),

  /** Empty or unset for AWS S3. */
  S3_ENDPOINT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('templater'),
  /** S3 keys never contain whitespace: stray spaces from copying are dropped. */
  S3_ACCESS_KEY_ID: z
    .string()
    .trim()
    .min(1, 'is empty: set it or S3_ACCESS_KEY_ID_FILE'),
  S3_SECRET_ACCESS_KEY: z
    .string()
    .trim()
    .min(1, 'is empty: set it or S3_SECRET_ACCESS_KEY_FILE'),
  /** Needed for SeaweedFS, MinIO and most self-hosted S3; leave false for AWS S3. */
  S3_FORCE_PATH_STYLE: bool.default(true),

  /** Chromium used for rendering (the Docker image installs it here). */
  CHROMIUM_PATH: z.string().default('/usr/bin/chromium'),
  /** Pages rendered at once per replica. */
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /** Longest a single render may take, loading included. */
  RENDER_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  /** Viewport width when the request gives none. */
  RENDER_DEFAULT_WIDTH: z.coerce.number().int().positive().default(1024),
  /** Largest width or height, in CSS pixels, a render may produce. */
  RENDER_MAX_DIMENSION: z.coerce.number().int().positive().default(8000),
  /** Let templates load http(s) resources. Off: only inline and data: URLs. */
  RENDER_ALLOW_NETWORK: bool.default(false),
  /** Largest template upload. */
  TEMPLATE_MAX_BYTES: z.coerce.number().int().positive().default(1_048_576),

  /** Run the render worker in this process (turn off for API-only replicas). */
  RENDER_WORKER: bool.default(true),
  /** Async jobs accepted while this many are waiting; 503 beyond it. */
  RENDER_QUEUE_LIMIT: z.coerce.number().int().positive().default(1000),

  /**
   * The address clients reach this service at, e.g. https://templater.example.com.
   * Used for absolute download links in MCP results; without it they are paths.
   */
  PUBLIC_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  /** Origins (hostnames) whose web pages may call /mcp from a browser. */
  MCP_ALLOWED_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    ),

  /** Serve the web panel at /panel (it still needs an API key to do anything). */
  PANEL_ENABLED: bool.default(true),

  /** Requests per minute per API key (per IP for unauthenticated routes). */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  /** Renders (sync or async, HTTP or MCP) per minute per API key. */
  RENDER_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),

  /** How long rendered files are kept before they are deleted. */
  RESULT_TTL_SECONDS: z.coerce.number().int().positive().default(900),
});

export type Env = z.infer<typeof envSchema>;

/** `ConfigModule`'s `validate`: resolves `_FILE` variables, then checks. */
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(
    resolveFileVariables(config, new Set(Object.keys(envSchema.shape))),
  );
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return result.data;
}
