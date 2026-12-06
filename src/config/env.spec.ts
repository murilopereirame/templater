import { resolveFileVariables, validateEnv } from './env.js';

const base = {
  ADMIN_API_KEY: 'a'.repeat(32),
  DATABASE_PASSWORD: 'pw',
  S3_ACCESS_KEY_ID: 'id',
  S3_SECRET_ACCESS_KEY: 'secret',
};

describe('resolveFileVariables', () => {
  const files: Record<string, string> = {
    '/run/secrets/admin': 'from-file\n',
    '/run/secrets/db': ' p@ss:w/rd #%$\'"\\ \r\n',
  };
  const names = new Set(['ADMIN_API_KEY', 'DATABASE_PASSWORD']);
  const read = (path: string) => {
    if (!(path in files)) throw new Error('ENOENT');
    return files[path];
  };

  it('reads <NAME>_FILE into <NAME>, without the final line break', () => {
    const env = resolveFileVariables(
      { ADMIN_API_KEY_FILE: '/run/secrets/admin' },
      names,
      read,
    );
    expect(env.ADMIN_API_KEY).toBe('from-file');
  });

  it('drops every final line break, keeping other whitespace', () => {
    const env = resolveFileVariables(
      { ADMIN_API_KEY_FILE: '/run/secrets/admin2' },
      names,
      (path) => (path === '/run/secrets/admin2' ? 'key \n\r\n' : ''),
    );
    expect(env.ADMIN_API_KEY).toBe('key ');
  });

  it('keeps special characters and spaces in a secret file', () => {
    const env = resolveFileVariables(
      { DATABASE_PASSWORD_FILE: '/run/secrets/db' },
      names,
      read,
    );
    expect(env.DATABASE_PASSWORD).toBe(' p@ss:w/rd #%$\'"\\ ');
  });

  it('keeps a value set directly', () => {
    const env = resolveFileVariables(
      { ADMIN_API_KEY: 'direct', ADMIN_API_KEY_FILE: '/run/secrets/admin' },
      names,
      read,
    );
    expect(env.ADMIN_API_KEY).toBe('direct');
  });

  it('ignores *_FILE variables it does not know', () => {
    const env = resolveFileVariables({ PIP_CONFIG_FILE: '/nope' }, names, read);
    expect(env).toEqual({ PIP_CONFIG_FILE: '/nope' });
  });

  it('names the variable when the file is missing', () => {
    expect(() =>
      resolveFileVariables({ DATABASE_PASSWORD_FILE: '/nope' }, names, read),
    ).toThrow(/DATABASE_PASSWORD_FILE/);
  });
});

describe('validateEnv', () => {
  it('drops whitespace around S3 keys', () => {
    const env = validateEnv({
      ...base,
      S3_ACCESS_KEY_ID: ' id ',
      S3_SECRET_ACCESS_KEY: 'secret \t',
    });
    expect([env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY]).toEqual([
      'id',
      'secret',
    ]);
  });

  it('rejects empty S3 keys instead of signing with them', () => {
    expect(() => validateEnv({ ...base, S3_SECRET_ACCESS_KEY: '  ' })).toThrow(
      /S3_SECRET_ACCESS_KEY.*is empty/,
    );
    expect(() => validateEnv({ ...base, S3_ACCESS_KEY_ID: '' })).toThrow(
      /S3_ACCESS_KEY_ID.*is empty/,
    );
  });

  it('applies defaults and coerces numbers and booleans', () => {
    const env = validateEnv({
      ...base,
      PORT: '8080',
      S3_FORCE_PATH_STYLE: 'false',
    });
    expect(env.PORT).toBe(8080);
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(env.RESULT_TTL_SECONDS).toBe(900);
  });

  it('treats an empty S3_ENDPOINT as unset (AWS S3)', () => {
    expect(
      validateEnv({ ...base, S3_ENDPOINT: '' }).S3_ENDPOINT,
    ).toBeUndefined();
  });

  it('rejects a short admin key', () => {
    expect(() => validateEnv({ ...base, ADMIN_API_KEY: 'short' })).toThrow(
      /ADMIN_API_KEY/,
    );
  });
});
