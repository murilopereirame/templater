// Rate limits, counted in Redis (see README for the compose dependencies).
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ADMIN, useTestEnv } from './support/env.js';

useTestEnv({ RATE_LIMIT_PER_MINUTE: '5', RENDER_RATE_LIMIT_PER_MINUTE: '2' });

describe('Rate limits (e2e)', () => {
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

  const newKey = async () =>
    (
      await request(app.getHttpServer())
        .post('/api-keys')
        .set(admin)
        .send({ name: 'rl' })
    ).body.key as string;

  it('gives each key its own budget, with Retry-After', async () => {
    const [a, b] = [await newKey(), await newKey()];
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .get('/templates')
        .set('Authorization', `Bearer ${a}`)
        .expect(200);
    }
    const limited = await request(app.getHttpServer())
      .get('/templates')
      .set('Authorization', `Bearer ${a}`)
      .expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    await request(app.getHttpServer())
      .get('/templates')
      .set('Authorization', `Bearer ${b}`)
      .expect(200);
  });

  it('limits renders separately, before any rendering happens', async () => {
    const k = await newKey();
    const render = () =>
      request(app.getHttpServer())
        .post('/render')
        .set('Authorization', `Bearer ${k}`)
        // An unknown template: allowed renders answer 404 without starting Chromium.
        .send({ templateId: '00000000-0000-4000-8000-000000000000' });
    expect((await render()).status).toBe(404);
    expect((await render()).status).toBe(404);
    const limited = await render();
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });

  it('never limits the admin or health checks', async () => {
    for (let i = 0; i < 8; i++) {
      await request(app.getHttpServer())
        .get('/templates')
        .set(admin)
        .expect(200);
      await request(app.getHttpServer()).get('/health').expect(200);
    }
  });
});
