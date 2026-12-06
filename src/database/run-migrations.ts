import type { DataSource } from 'typeorm';

/** Any fixed number: every replica and `npm run migrate` take the same lock. */
const LOCK_ID = 7_301_884;

/**
 * Applies pending migrations. A Postgres advisory lock, held on its own
 * connection, makes replicas that start together take turns: the first one
 * migrates, the others then find nothing left to do.
 */
export async function runMigrations(dataSource: DataSource) {
  const lock = dataSource.createQueryRunner();
  await lock.connect();
  try {
    await lock.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    try {
      const applied = await dataSource.runMigrations({ transaction: 'each' });
      return applied.map((m) => m.name);
    } finally {
      await lock.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
    }
  } finally {
    await lock.release();
  }
}
