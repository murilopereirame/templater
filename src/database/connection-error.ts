/** Postgres' SQLSTATE for a wrong password. */
const INVALID_PASSWORD = '28P01';

/**
 * A wrong password won't fix itself, so the app stops at once instead of
 * retrying. The usual cause is an env file that cut the password short.
 */
export function isWrongPassword(error: unknown) {
  return (error as { code?: unknown } | null)?.code === INVALID_PASSWORD;
}

export function wrongPasswordHint(user: string) {
  return (
    `Postgres rejected the password for user "${user}". ` +
    'If DATABASE_PASSWORD is in a .env or env file and has a # or spaces, ' +
    "quote it in single quotes (DATABASE_PASSWORD='p#ss'): unquoted, " +
    'everything from the # on is read as a comment. Docker Compose also ' +
    'replaces $ in env files and compose.yaml (write $$). ' +
    'DATABASE_PASSWORD_FILE pointing to a file or Docker secret avoids both.'
  );
}
