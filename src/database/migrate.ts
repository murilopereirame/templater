import { DataSource } from 'typeorm';
import { validateEnv } from '../config/env.js';
import { isWrongPassword, wrongPasswordHint } from './connection-error.js';
import { dataSourceOptions } from './data-source-options.js';

// Applies pending migrations, then exits. Run once per release:
// `npm run migrate` locally, the `migrate` service in the Swarm stack.
// An advisory lock keeps two runs from migrating at the same time.
const LOCK_ID = 7_301_884;

const env = validateEnv(process.env);
const dataSource = new DataSource(dataSourceOptions(env));
await dataSource.initialize().catch((error: unknown) => {
  if (isWrongPassword(error))
    console.error(wrongPasswordHint(env.DATABASE_USER));
  throw error;
});
try {
  await dataSource.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
  const applied = await dataSource.runMigrations({ transaction: 'each' });
  console.log(
    applied.length
      ? `Applied: ${applied.map((m) => m.name).join(', ')}`
      : 'Database is up to date',
  );
} finally {
  await dataSource.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
  await dataSource.destroy();
}
