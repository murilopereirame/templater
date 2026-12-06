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

  it('sets an expiry date at creation and changes name and expiry later', async () => {
    const server = app.getHttpServer();
    const inAYear = new Date(Date.now() + 365 * 86_400_000).toISOString();
    const created = await request(server)
      .post('/api-keys')
      .set(admin)
      .send({ name: 'dated', expiresAt: inAYear })
      .expect(201);
    const { id, key } = created.body as { id: string; key: string };
    expect(created.body.expiresAt).toBe(inAYear);

    await request(server)
      .post('/api-keys')
      .set(admin)
      .send({ name: 'past', expiresAt: '2020-01-01' })
      .expect(400);
    await request(server)
      .post('/api-keys')
      .set(admin)
      .send({ name: 'both', expiresAt: inAYear, expiresInDays: 3 })
      .expect(400);

    const renamed = await request(server)
      .patch(`/api-keys/${id}`)
      .set(admin)
      .send({ name: 'renamed', expiresAt: null })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: 'renamed', expiresAt: null });
    const me = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${key}`)
      .expect(200);
    expect(me.body.name).toBe('renamed');

    await request(server)
      .patch(`/api-keys/${id}`)
      .set(admin)
      .send({ expiresAt: '2999-12-31' })
      .expect(200);
    await request(server)
      .patch(`/api-keys/${id}`)
      .set('Authorization', `Bearer ${key}`)
      .send({ name: 'mine' })
      .expect(403);
    await request(server)
      .patch(`/api-keys/${id}`)
      .set(admin)
      .send({})
      .expect(400);

    await request(server).delete(`/api-keys/${id}`).set(admin).expect(204);
    await request(server)
      .patch(`/api-keys/${id}`)
      .set(admin)
      .send({ name: 'back' })
      .expect(409);
    await request(server)
      .patch('/api-keys/nope')
      .set(admin)
      .send({ name: 'x' })
      .expect(404);
  });

  it('grants and takes away the templates:write permission', async () => {
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/api-keys')
      .set(admin)
      .send({ name: 'writer', permissions: ['templates:write'] })
      .expect(201);
    expect(created.body.permissions).toEqual(['templates:write']);
    const writer = { Authorization: `Bearer ${created.body.key}` };

    const template = await request(server)
      .post('/templates')
      .set(writer)
      .send({ name: `perm-${Date.now()}`, html: '<b>{{x}}</b>' })
      .expect(201);
    await request(server)
      .patch(`/templates/${template.body.id}`)
      .set(writer)
      .send({ html: '<i>{{x}}</i>' })
      .expect(200);
    // Still not the admin: keys stay admin-only.
    await request(server).get('/api-keys').set(writer).expect(403);

    await request(server)
      .patch(`/api-keys/${created.body.id}`)
      .set(admin)
      .send({ permissions: [] })
      .expect(200);
    await request(server)
      .delete(`/templates/${template.body.id}`)
      .set(writer)
      .expect(403);
    await request(server)
      .delete(`/templates/${template.body.id}`)
      .set(admin)
      .expect(204);

    await request(server)
      .post('/api-keys')
      .set(admin)
      .send({ name: 'bad', permissions: ['keys:write'] })
      .expect(400);
    await request(server)
      .delete(`/api-keys/${created.body.id}`)
      .set(admin)
      .expect(204);
  });

  it('validates the body', async () => {
    await request(app.getHttpServer())
      .post('/api-keys')
      .set(admin)
      .send({})
      .expect(400);
  });
});
