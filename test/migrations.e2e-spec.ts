// Migrations on start: replicas that boot together must take turns. Needs
// Postgres (the compose one; its user may create databases).
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { validateEnv } from '../src/config/env.js';
import { dataSourceOptions } from '../src/database/data-source-options.js';
import { runMigrations } from '../src/database/run-migrations.js';
import { useTestEnv } from './support/env.js';

useTestEnv();

describe('Migrations (e2e)', () => {
  const env = validateEnv(process.env);
  const name = `templater_migrations_${Date.now()}`;
  let admin: DataSource;

  beforeAll(async () => {
    admin = await new DataSource(dataSourceOptions(env)).initialize();
    await admin.query(`CREATE DATABASE "${name}"`);
  });

  afterAll(async () => {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.destroy();
  });

  const connect = () =>
    new DataSource(
      dataSourceOptions({ ...env, DATABASE_NAME: name }),
    ).initialize();

  it('applies them once when several replicas start together', async () => {
    const replicas = await Promise.all([connect(), connect(), connect()]);
    try {
      const results = await Promise.all(replicas.map(runMigrations));
      // One replica applied everything; the others found nothing to do.
      expect(results.filter((applied) => applied.length)).toHaveLength(1);
      const [{ count }] = await replicas[0].query(
        'SELECT count(*)::int AS count FROM migrations',
      );
      expect(count).toBe(results.flat().length);
      await replicas[0].query('SELECT 1 FROM templates LIMIT 1');
    } finally {
      await Promise.all(replicas.map((r) => r.destroy()));
    }
  });

  it('runs them when the app starts, on an empty database', async () => {
    const fresh = `${name}_app`;
    await admin.query(`CREATE DATABASE "${fresh}"`);
    process.env.DATABASE_NAME = fresh;
    try {
      const { AppModule } = await import('../src/app.module.js');
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      const app = moduleRef.createNestApplication();
      await app.init();
      const tables = await app
        .get(DataSource)
        .query(
          "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_name IN ('templates', 'api_keys')",
        );
      expect(tables[0].count).toBe(2);
      await app.close();
    } finally {
      delete process.env.DATABASE_NAME;
      await admin.query(`DROP DATABASE IF EXISTS "${fresh}" WITH (FORCE)`);
    }
  });
});
