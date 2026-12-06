// The web panel and the endpoints it relies on: /me, template fields and the
// live preview. Needs Postgres and S3 storage (see templates-render).
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ADMIN, useTestEnv } from './support/env.js';

useTestEnv();

const INVOICE = `<h1>{{title}}</h1>{{#if paid}}PAID{{/if}}
<ul>{{#each items}}<li>{{name}}: {{price}}</li>{{/each}}</ul>`;

describe('Panel (e2e)', () => {
  let app: INestApplication;
  let clientKey: string;
  let templateId: string;
  const admin = { Authorization: `Bearer ${ADMIN}` };
  const client = () => ({ Authorization: `Bearer ${clientKey}` });

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    clientKey = (
      await request(app.getHttpServer())
        .post('/api-keys')
        .set(admin)
        .send({ name: 'panel-e2e' })
        .expect(201)
    ).body.key;
    templateId = (
      await request(app.getHttpServer())
        .post('/templates')
        .set(admin)
        .send({ name: `invoice-${Date.now()}`, html: INVOICE })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (templateId) {
      await request(app.getHttpServer())
        .delete(`/templates/${templateId}`)
        .set(admin);
    }
    await app?.close();
  });

  it('serves the page and its files without a key, with a strict CSP', async () => {
    await request(app.getHttpServer())
      .get('/panel')
      .expect(301)
      .expect('Location', 'panel/');
    const page = await request(app.getHttpServer())
      .get('/panel/')
      .expect(200)
      .expect('Content-Type', /text\/html/);
    expect(page.text).toContain('<script type="module" src="app.js">');
    expect(page.headers['content-security-policy']).toContain(
      "script-src 'self'",
    );
    await request(app.getHttpServer())
      .get('/panel/app.js')
      .expect(200)
      .expect('Content-Type', /text\/javascript/);
    await request(app.getHttpServer()).get('/panel/app.css').expect(200);
    await request(app.getHttpServer()).get('/panel/secret.txt').expect(404);
    await request(app.getHttpServer())
      .get('/panel/..%2Fpackage.json')
      .expect(404);
  });

  it('says who a key belongs to', async () => {
    await request(app.getHttpServer()).get('/me').expect(401);
    const me = await request(app.getHttpServer())
      .get('/me')
      .set(admin)
      .expect(200);
    expect(me.body).toEqual({
      id: 'admin',
      name: 'admin',
      role: 'admin',
      permissions: ['templates:write'],
    });
    const other = await request(app.getHttpServer())
      .get('/me')
      .set(client())
      .expect(200);
    expect(other.body).toMatchObject({
      name: 'panel-e2e',
      role: 'client',
      permissions: [],
    });
  });

  it('lists the values a template reads, with example data', async () => {
    const res = await request(app.getHttpServer())
      .get(`/templates/${templateId}/fields`)
      .set(client())
      .expect(200);
    expect(res.body.fields).toEqual([
      { name: 'title', type: 'text' },
      { name: 'paid', type: 'boolean' },
      {
        name: 'items',
        type: 'list',
        fields: [
          { name: 'name', type: 'text' },
          { name: 'price', type: 'text' },
        ],
      },
    ]);
    expect(res.body.sample).toEqual({
      title: 'title',
      paid: true,
      items: [{ name: 'name', price: 'price' }],
    });
  });

  it('fills unsaved HTML for the live preview', async () => {
    const res = await request(app.getHttpServer())
      .post('/templates/preview')
      .set(client())
      .send({
        html: INVOICE,
        data: { title: '<Hi>', items: [{ name: 'Pen', price: 2 }] },
      })
      .expect(200);
    expect(res.body.html).toContain('<h1>&lt;Hi&gt;</h1>');
    expect(res.body.html).toContain('<li>Pen: 2</li>');
    expect(res.body.html).not.toContain('PAID');
    expect(res.body.fields).toHaveLength(3);

    const broken = await request(app.getHttpServer())
      .post('/templates/preview')
      .set(client())
      .send({ html: '{{#if}}' })
      .expect(422);
    expect(broken.body.message).toMatch(/^Template error/);
  });
});
