// Runs against real Postgres, Redis, S3 storage and Chromium (see
// templates-render.e2e-spec.ts), with a 2-second result TTL.
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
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
  RESULT_TTL_SECONDS: '2',
});

function readSecret(path: string) {
  return readFileSync(path, 'utf8').trim();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Busy for ~800 ms in the page, so a job is observable while it runs.
const SLOW = `<div style="width:120px;height:40px">{{label}}</div>
<script>const t = Date.now(); while (Date.now() - t < 800) {}</script>`;

interface JobView {
  jobId: string;
  token: string;
  status: string;
  position?: number;
  etaSeconds?: number;
  result?: { downloadUrl: string; filename: string; expiresAt: string };
}

describe('Async jobs (e2e)', () => {
  let app: INestApplication;
  let url: string;
  let key: string;
  let otherKey: string;
  let templateId: string;
  const admin = { Authorization: `Bearer ${ADMIN}` };
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    const newKey = async (name: string) =>
      (
        await request(app.getHttpServer())
          .post('/api-keys')
          .set(admin)
          .send({ name })
      ).body.key as string;
    key = await newKey('jobs-e2e');
    otherKey = await newKey('jobs-e2e-other');

    const created = await request(app.getHttpServer())
      .post('/templates')
      .set(admin)
      .send({ name: `slow-${Date.now()}`, html: SLOW })
      .expect(201);
    templateId = created.body.id;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    if (templateId) {
      await request(app.getHttpServer())
        .delete(`/templates/${templateId}`)
        .set(admin);
    }
    await app?.close();
  });

  const queue = async (body: object = {}) => {
    const res = await request(app.getHttpServer())
      .post('/render?async=true')
      .set('Authorization', `Bearer ${key}`)
      .send({ templateId, data: { label: 'hi' }, ...body })
      .expect(202);
    expect(res.headers.location).toBe(`/jobs/${res.body.jobId}`);
    return res.body as JobView;
  };

  const status = async (jobId: string, k = key) =>
    request(app.getHttpServer())
      .get(`/jobs/${jobId}`)
      .set('Authorization', `Bearer ${k}`);

  const connect = (auth: object) => {
    const socket = io(`${url}/jobs`, {
      transports: ['websocket'],
      auth,
      reconnection: false,
    });
    sockets.push(socket);
    return socket;
  };

  it('queues a render, reports position and ETA, then serves the file', async () => {
    // More jobs than one replica renders at once, so the last one waits.
    const jobs = await Promise.all(Array.from({ length: 6 }, () => queue()));
    const last = jobs[jobs.length - 1];
    const queued = (await status(last.jobId)).body as JobView;
    expect(['queued', 'processing']).toContain(queued.status);
    expect(queued.etaSeconds).toBeGreaterThanOrEqual(1);

    let done: JobView | undefined;
    for (let i = 0; i < 40 && done?.status !== 'completed'; i++) {
      await sleep(250);
      done = (await status(last.jobId)).body;
    }
    expect(done?.status).toBe('completed');
    const url = done!.result!.downloadUrl;
    expect(url).toMatch(
      new RegExp(`^/jobs/${last.jobId}/download\\?token=[\\w-]{43}$`),
    );

    // The link alone is enough: no Authorization header.
    const file = await request(app.getHttpServer())
      .get(url)
      .expect(200)
      .expect('Content-Type', 'image/png');
    expect(file.headers['content-disposition']).toMatch(
      /attachment; filename=".+\.png"/,
    );
    // The owner's key still works without the link's secret.
    await request(app.getHttpServer())
      .get(`/jobs/${last.jobId}/download`)
      .set('Authorization', `Bearer ${key}`)
      .expect(200);
  }, 20_000);

  it('refuses a download without the link secret or a key', async () => {
    const job = await queue();
    const server = app.getHttpServer();
    await request(server).get(`/jobs/${job.jobId}/download`).expect(401);
    await request(server)
      .get(`/jobs/${job.jobId}/download?token=wrong`)
      .expect(404);
    await request(server)
      .get(`/jobs/${job.jobId}/download`)
      .set('Authorization', `Bearer ${otherKey}`)
      .expect(404);
  });

  it('hides a job from other keys, but not from the admin', async () => {
    const job = await queue();
    await status(job.jobId, otherKey).then((r) => expect(r.status).toBe(404));
    await status(job.jobId, ADMIN).then((r) => expect(r.status).toBe(200));
  });

  it('pushes status changes over the WebSocket', async () => {
    const socket = connect({ token: key });
    await new Promise<void>((resolve) => socket.on('connect', resolve));
    const job = await queue();
    const events: string[] = [];
    const completed = new Promise<JobView>((resolve) =>
      socket.on('job', (view: JobView) => {
        events.push(view.status);
        if (view.status === 'completed') resolve(view);
      }),
    );
    const ack = (await socket.emitWithAck('subscribe', {
      jobId: job.jobId,
    })) as JobView;
    expect(ack.jobId).toBe(job.jobId);
    const view = ack.status === 'completed' ? ack : await completed;
    expect(view.result?.filename).toMatch(/\.png$/);
  }, 15_000);

  it('refuses sockets without a valid key', async () => {
    for (const auth of [{}, { token: 'tpl_nope_nope' }]) {
      const error = await new Promise<Error>((resolve) =>
        connect(auth).on('connect_error', resolve),
      );
      expect(error.message).toBe('Unauthorized');
    }
  });

  it('deletes the file and forgets the job after the TTL', async () => {
    const job = await queue();
    let view: JobView | undefined;
    for (let i = 0; i < 40 && view?.status !== 'completed'; i++) {
      await sleep(200);
      view = (await status(job.jobId)).body;
    }
    expect(view?.status).toBe('completed');
    await sleep(3500);
    await status(job.jobId).then((r) => expect(r.status).toBe(404));
    await request(app.getHttpServer())
      .get(`/jobs/${job.jobId}/download`)
      .set('Authorization', `Bearer ${key}`)
      .expect(404);
  }, 20_000);
});
