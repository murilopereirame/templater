// Runs against real Postgres and S3 storage: start them first with
// `docker compose up -d postgres seaweedfs storage-init`, then `npm run migrate`.
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import request from 'supertest';

const ADMIN = 'e2e-admin-key-'.padEnd(40, 'x');
Object.assign(process.env, {
  ADMIN_API_KEY: ADMIN,
  DATABASE_PASSWORD:
    process.env.DATABASE_PASSWORD ?? readSecret('secrets/db_password.txt'),
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? 'templater',
  S3_SECRET_ACCESS_KEY:
    process.env.S3_SECRET_ACCESS_KEY ?? readSecret('secrets/s3_secret_key.txt'),
});

function readSecret(path: string) {
  return readFileSync(path, 'utf8').trim();
}

describe('API keys (e2e)', () => {
  let app: INestApplication;
  const admin = { Authorization: `Bearer ${ADMIN}` };

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('serves /health and /ready without a key', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer()).get('/ready').expect(200);
  });

  it('answers 401 without a key or with a wrong one', async () => {
    await request(app.getHttpServer()).get('/api-keys').expect(401);
    await request(app.getHttpServer())
      .get('/api-keys')
      .set('Authorization', 'Bearer wrong')
      .expect(401);
  });

  it('lets the admin create, use and revoke a client key', async () => {
    const created = await request(app.getHttpServer())
      .post('/api-keys')
      .set(admin)
      .send({ name: 'e2e' })
      .expect(201);
    const { id, key } = created.body as { id: string; key: string };
    expect(key).toMatch(/^tpl_/);

    // A client key signs in, but can't manage keys.
    await request(app.getHttpServer())
      .get('/api-keys')
      .set('Authorization', `Bearer ${key}`)
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api-keys/${id}`)
      .set(admin)
      .expect(204);
    await request(app.getHttpServer())
      .get('/api-keys')
      .set('Authorization', `Bearer ${key}`)
      .expect(401);
  });

  it('validates the body', async () => {
    await request(app.getHttpServer())
      .post('/api-keys')
      .set(admin)
      .send({})
      .expect(400);
  });
});
