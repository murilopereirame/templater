import { DataSource } from 'typeorm';
import { validateEnv } from '../config/env.js';
import { isWrongPassword, wrongPasswordHint } from './connection-error.js';
import { dataSourceOptions } from './data-source-options.js';
import { runMigrations } from './run-migrations.js';

// Applies pending migrations, then exits. The app does this itself when it
// starts (DATABASE_MIGRATE_ON_START); this is for running them by hand or in
// CI. It takes the same lock as the app.
const env = validateEnv(process.env);
const dataSource = new DataSource(dataSourceOptions(env));
await dataSource.initialize().catch((error: unknown) => {
  if (isWrongPassword(error))
    console.error(wrongPasswordHint(env.DATABASE_USER));
  throw error;
});
try {
  const applied = await runMigrations(dataSource);
  console.log(
    applied.length
      ? `Applied: ${applied.join(', ')}`
      : 'Database is up to date',
  );
} finally {
  await dataSource.destroy();
}
