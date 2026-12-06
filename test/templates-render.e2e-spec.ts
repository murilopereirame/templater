// Runs against real Postgres, S3 storage and Chromium. Start the dependencies
// with `docker compose up -d postgres seaweedfs storage-init`, run
// `npm run migrate`, and point CHROMIUM_PATH at a Chrome or Chromium binary.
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
  RENDER_TIMEOUT_MS: '3000',
});

function readSecret(path: string) {
  return readFileSync(path, 'utf8').trim();
}

const binary = (
  res: request.Response,
  done: (e: Error | null, b: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

const CARD = `<!doctype html><html><head><style>
  body { margin: 0 } .card { width: 300px; height: 100px; margin: 10px; background: #123 }
</style></head><body><div class="card">{{title}}</div></body></html>`;

describe('Templates and rendering (e2e)', () => {
  let app: INestApplication;
  let clientKey: string;
  let templateId: string;
  const admin = { Authorization: `Bearer ${ADMIN}` };
  const name = `card-${Date.now()}`;

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    const key = await request(app.getHttpServer())
      .post('/api-keys')
      .set(admin)
      .send({ name: 'render-e2e' })
      .expect(201);
    clientKey = key.body.key;
  });

  afterAll(async () => {
    if (templateId) {
      await request(app.getHttpServer())
        .delete(`/templates/${templateId}`)
        .set(admin);
    }
    await app?.close();
  });

  const client = () => ({ Authorization: `Bearer ${clientKey}` });

  it('lets only the admin create templates', async () => {
    await request(app.getHttpServer())
      .post('/templates')
      .set(client())
      .send({ name, html: CARD })
      .expect(403);

    const created = await request(app.getHttpServer())
      .post('/templates')
      .set(admin)
      .send({ name, html: CARD })
      .expect(201);
    templateId = created.body.id;
    expect(created.body.storagePath).toBe(`${templateId}.hbs`);

    await request(app.getHttpServer())
      .post('/templates')
      .set(admin)
      .send({ name, html: CARD })
      .expect(409);
  });

  it('lets clients list and read templates', async () => {
    const list = await request(app.getHttpServer())
      .get('/templates')
      .set(client())
      .expect(200);
    expect(list.body.map((t: { id: string }) => t.id)).toContain(templateId);
    const source = await request(app.getHttpServer())
      .get(`/templates/${templateId}/source`)
      .set(client())
      .expect(200);
    expect(source.text).toBe(CARD);
  });

  it('renders a PNG cropped to the content', async () => {
    const res = await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({ templateId, data: { title: 'Hi' } })
      .buffer(true)
      .parse(binary)
      .expect(200)
      .expect('Content-Type', 'image/png')
      .expect('Content-Disposition', `attachment; filename="${name}.png"`);
    const png = res.body as Buffer;
    // PNG IHDR: width and height at bytes 16-23.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([300, 100]);
  });

  it('renders WebP at the requested size and scale, and a PDF', async () => {
    const webp = await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({
        templateId,
        format: 'webp',
        width: 200,
        height: 50,
        scale: 2,
        filename: 'x',
      })
      .buffer(true)
      .parse(binary)
      .expect(200)
      .expect('Content-Type', 'image/webp')
      .expect('Content-Disposition', 'attachment; filename="x.webp"');
    const sharp = (await import('sharp')).default;
    const meta = await sharp(webp.body as Buffer).metadata();
    expect([meta.width, meta.height]).toEqual([400, 100]);

    const pdf = await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({ templateId, format: 'pdf' })
      .buffer(true)
      .parse(binary)
      .expect(200)
      .expect('Content-Type', 'application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('uses the new HTML after an update', async () => {
    await request(app.getHttpServer())
      .patch(`/templates/${templateId}`)
      .set(admin)
      .send({ html: CARD.replace('300px', '120px') })
      .expect(200);
    const res = await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({ templateId })
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect((res.body as Buffer).readUInt32BE(16)).toBe(120);
  });

  it('answers 422 for a template error, 404 for an unknown template', async () => {
    const broken = await request(app.getHttpServer())
      .post('/templates')
      .set(admin)
      .send({ name: `${name}-broken`, html: '{{#if}}' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({ templateId: broken.body.id })
      .expect(422);
    await request(app.getHttpServer())
      .delete(`/templates/${broken.body.id}`)
      .set(admin)
      .expect(204);

    await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({ templateId: '00000000-0000-4000-8000-000000000000' })
      .expect(404);
  });

  it('answers 504 when a page never finishes', async () => {
    const slow = await request(app.getHttpServer())
      .post('/templates')
      .set(admin)
      .send({
        name: `${name}-slow`,
        html: '<div>x</div><script>for(;;){}</script>',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/render')
      .set(client())
      .send({ templateId: slow.body.id })
      .expect(504);
    await request(app.getHttpServer())
      .delete(`/templates/${slow.body.id}`)
      .set(admin)
      .expect(204);
  }, 15_000);
});
