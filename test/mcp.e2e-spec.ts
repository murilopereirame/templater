// MCP over HTTP against the real app and its compose dependencies, plus Chromium.
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { ADMIN, useTestEnv } from './support/env.js';

useTestEnv();

interface RpcResult {
  result?: {
    content?: {
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
    tools?: { name: string }[];
  };
  error?: { message: string };
}

describe('MCP (e2e)', () => {
  let app: INestApplication;
  let url: string;
  let key: string;
  let templateId: string;
  let nextId = 1;

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/mcp`;
    key = (
      await request(app.getHttpServer())
        .post('/api-keys')
        .set('Authorization', `Bearer ${ADMIN}`)
        .send({ name: 'mcp-e2e' })
    ).body.key;
  });

  afterAll(async () => {
    if (templateId) {
      await request(app.getHttpServer())
        .delete(`/templates/${templateId}`)
        .set('Authorization', `Bearer ${ADMIN}`);
    }
    await app?.close();
  });

  /** One JSON-RPC call; the answer may come as JSON or as an SSE stream. */
  async function rpc(
    token: string | null,
    method: string,
    params: object = {},
  ) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    });
    const text = await res.text();
    if (!res.ok) return { status: res.status, body: {} as RpcResult };
    const messages = text.startsWith('{')
      ? [text]
      : text
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6));
    // The last message is the response; earlier ones are progress notifications.
    return {
      status: res.status,
      body: JSON.parse(messages[messages.length - 1]) as RpcResult,
    };
  }

  const call = (token: string, name: string, args: object = {}) =>
    rpc(token, 'tools/call', { name, arguments: args }).then(
      (r) => r.body.result!,
    );

  it('refuses requests without a key', async () => {
    expect((await rpc(null, 'tools/list')).status).toBe(401);
  });

  it('lists its tools', async () => {
    const { body } = await rpc(key, 'tools/list');
    expect(body.result?.tools?.map((t) => t.name).sort()).toEqual([
      'create_template',
      'get_render_job',
      'get_template',
      'list_templates',
      'render_template',
      'update_template',
    ]);
  });

  it('lets the admin and keys allowed to manage templates create them', async () => {
    const refused = await call(key, 'create_template', {
      name: 'mcp-x',
      html: '<b>x</b>',
    });
    expect(refused.isError).toBe(true);
    expect(refused.content?.[0].text).toMatch(/templates:write/);

    const writer = (
      await request(app.getHttpServer())
        .post('/api-keys')
        .set('Authorization', `Bearer ${ADMIN}`)
        .send({ name: 'mcp-writer', permissions: ['templates:write'] })
        .expect(201)
    ).body.key as string;
    const byKey = await call(writer, 'create_template', {
      name: `mcp-writer-${Date.now()}`,
      html: '<b>{{x}}</b>',
    });
    expect(byKey.isError).toBeFalsy();
    await request(app.getHttpServer())
      .delete(`/templates/${JSON.parse(byKey.content![0].text!).id}`)
      .set('Authorization', `Bearer ${writer}`)
      .expect(204);

    const created = await call(ADMIN, 'create_template', {
      name: `mcp-${Date.now()}`,
      html: '<div style="width:80px;height:30px;background:#c00">{{word}}</div>',
    });
    expect(created.isError).toBeFalsy();
    templateId = JSON.parse(created.content![0].text!).id;
  });

  it('lists and reads templates', async () => {
    const list = await call(key, 'list_templates');
    expect(list.content?.[0].text).toContain(templateId);
    const template = await call(key, 'get_template', { templateId });
    expect(JSON.parse(template.content![0].text!).html).toContain('{{word}}');
  });

  it('renders an image inline, with a download link', async () => {
    const result = await call(key, 'render_template', {
      templateId,
      data: { word: 'hi' },
      format: 'png',
    });
    expect(result.isError).toBeFalsy();
    const job = result.structuredContent as {
      status: string;
      jobId: string;
      result: { downloadUrl: string };
    };
    expect(job.status).toBe('completed');
    expect(job.result.downloadUrl).toMatch(
      new RegExp(`^/jobs/${job.jobId}/download\\?token=`),
    );
    const image = result.content?.find((c) => c.type === 'image');
    expect(image?.mimeType).toBe('image/png');
    expect(Buffer.from(image!.data!, 'base64').subarray(1, 4).toString()).toBe(
      'PNG',
    );
  }, 20_000);

  it('queues without waiting, then reports the job', async () => {
    const queued = await call(key, 'render_template', {
      templateId,
      format: 'pdf',
      waitSeconds: 0,
    });
    const { jobId, token } = queued.structuredContent as {
      jobId: string;
      token?: string;
    };
    expect(token).toBeUndefined(); // only jobId over MCP
    let status = '';
    for (let i = 0; i < 40 && status !== 'completed'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const job = await call(key, 'get_render_job', { jobId });
      status = (job.structuredContent as { status: string }).status;
    }
    expect(status).toBe('completed');
  }, 20_000);

  it('validates arguments', async () => {
    const result = await call(key, 'render_template', { templateId: 'nope' });
    expect(result.isError).toBe(true);
  });
});
