import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationContext } from '@nestjs/authentication';
import { Tool, type McpContext } from '@nestjs/mcp';
import { z } from 'zod';
import { can } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import type { Env } from '../config/env.js';
import { JobsService } from '../jobs/jobs.service.js';
import type { JobView } from '../jobs/jobs.types.js';
import { RenderQuota } from '../rate-limit/render-quota.js';
import { renderOptionsSchema } from '../render/render.schemas.js';
import { TemplatesService } from '../templates/templates.service.js';
import {
  createTemplateSchema,
  updateTemplateSchema,
} from '../templates/templates.schemas.js';

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/** Images up to this size come back inline in the tool result. */
const INLINE_IMAGE_LIMIT = 4 * 1024 * 1024;

const renderToolSchema = renderOptionsSchema.extend({
  templateId: z.uuid().describe('Template id, from list_templates'),
  data: z
    .record(z.string(), z.unknown())
    .default({})
    .describe("Values for the template's {{expressions}}"),
  filename: z
    .string()
    .regex(/^[\w.-]+$/)
    .max(100)
    .optional(),
  waitSeconds: z
    .number()
    .int()
    .min(0)
    .max(60)
    .default(30)
    .describe(
      'How long to wait for the file. 0 queues it and returns a jobId at once; check it with get_render_job.',
    ),
});

/**
 * The MCP face of the service, on POST /mcp with the same API keys as the
 * REST API (`Authorization: Bearer <key>`). Renders go through the job queue,
 * so they share the workers, the ETA and the 15-minute expiry.
 */
@Injectable()
export class TemplaterTools {
  constructor(
    private readonly templates: TemplatesService,
    private readonly jobs: JobsService,
    private readonly auth: AuthenticationContext,
    private readonly config: ConfigService<Env, true>,
    private readonly quota: RenderQuota,
  ) {}

  @Tool({
    name: 'list_templates',
    description:
      'List the templates that can be rendered: id, name and last change. Use the id with render_template.',
    annotations: { readOnlyHint: true },
  })
  async listTemplates() {
    const templates = await this.templates.list();
    return templates.map((t) => ({
      id: t.id,
      name: t.name,
      updatedAt: t.updatedAt,
    }));
  }

  @Tool({
    name: 'get_template',
    description:
      "A template's HTML source, to see which {{expressions}} it expects in `data`.",
    inputSchema: z.object({ templateId: z.uuid() }),
    annotations: { readOnlyHint: true },
  })
  async getTemplate({ templateId }: { templateId: string }) {
    const template = await this.templates.get(templateId);
    return {
      id: template.id,
      name: template.name,
      updatedAt: template.updatedAt,
      html: await this.templates.source(template),
    };
  }

  @Tool({
    name: 'render_template',
    description:
      'Fill a template with data and render it to PNG, WebP or PDF. Waits up to waitSeconds; ' +
      'images come back inline, and every result has a download link valid for 15 minutes ' +
      'that works without an API key (share it as is). ' +
      'If it is not done in time, the result has a jobId for get_render_job.',
    inputSchema: renderToolSchema,
  })
  async renderTemplate(
    input: z.infer<typeof renderToolSchema>,
    ctx: McpContext,
  ) {
    const { waitSeconds, ...request } = input;
    const user = this.user();
    await this.quota.consume(user);
    let job = await this.jobs.enqueue(request, user);
    const deadline = Date.now() + waitSeconds * 1000;
    while (!this.isFinal(job) && Date.now() < deadline) {
      if (job.etaSeconds) {
        await ctx.reportProgress(
          0,
          job.etaSeconds,
          `${job.status}, about ${job.etaSeconds}s left`,
        );
      }
      await sleep(250, ctx.signal);
      job = await this.jobs.status(job.jobId, user);
    }
    return this.result(job, user);
  }

  @Tool({
    name: 'get_render_job',
    description:
      'Status of a render started by render_template: queued (with position and ETA), processing, ' +
      'completed (with the file) or failed.',
    inputSchema: z.object({
      jobId: z.uuid().describe('The jobId from render_template'),
      includeFile: z
        .boolean()
        .default(true)
        .describe('Return a finished image inline'),
    }),
    annotations: { readOnlyHint: true },
  })
  async getRenderJob({
    jobId,
    includeFile,
  }: {
    jobId: string;
    includeFile: boolean;
  }) {
    const user = this.user();
    const job = await this.jobs.status(jobId, user);
    return this.result(job, user, includeFile);
  }

  @Tool({
    name: 'create_template',
    description:
      'Store a new template: HTML with Handlebars {{expressions}}. Returns its id. Needs the admin key or a key allowed to manage templates.',
    inputSchema: createTemplateSchema,
  })
  async createTemplate(input: z.infer<typeof createTemplateSchema>) {
    this.requireTemplatesWrite();
    const template = await this.templates.create(input);
    return { id: template.id, name: template.name };
  }

  @Tool({
    name: 'update_template',
    description:
      "Change a template's name and/or HTML. Needs the admin key or a key allowed to manage templates.",
    inputSchema: z.object({ templateId: z.uuid() }).and(updateTemplateSchema),
  })
  async updateTemplate(input: {
    templateId: string;
    name?: string;
    html?: string;
  }) {
    this.requireTemplatesWrite();
    const { templateId, ...changes } = input;
    const template = await this.templates.update(templateId, changes);
    return {
      id: template.id,
      name: template.name,
      updatedAt: template.updatedAt,
    };
  }

  private user(): Principal {
    return this.auth.requireUser();
  }

  private requireTemplatesWrite() {
    if (!can(this.user(), 'templates:write')) {
      throw new ForbiddenException(
        'This tool needs the admin key or a key with the templates:write permission (set it on the key in the panel)',
      );
    }
  }

  private isFinal(job: JobView) {
    return job.status === 'completed' || job.status === 'failed';
  }

  private async result(job: JobView, user: Principal, includeFile = true) {
    const base = this.config.get('PUBLIC_URL');
    // `token` is a deprecated alias of `jobId` for HTTP clients; agents get one name.
    const { token: _alias, ...rest } = job;
    const view = rest.result
      ? {
          ...rest,
          result: {
            ...rest.result,
            downloadUrl: base
              ? new URL(rest.result.downloadUrl, base).href
              : rest.result.downloadUrl,
          },
        }
      : rest;
    const content: (
      | { type: 'text'; text: string }
      | { type: 'image'; data: string; mimeType: string }
    )[] = [{ type: 'text', text: JSON.stringify(view, null, 2) }];

    if (
      includeFile &&
      job.status === 'completed' &&
      job.result?.contentType.startsWith('image/') &&
      job.result.size <= INLINE_IMAGE_LIMIT
    ) {
      const file = await this.jobs.download(job.jobId, user);
      const chunks: Buffer[] = [];
      for await (const chunk of file.body)
        chunks.push(Buffer.from(chunk as Uint8Array));
      content.push({
        type: 'image',
        data: Buffer.concat(chunks).toString('base64'),
        mimeType: job.result.contentType,
      });
    }
    return {
      content,
      structuredContent: view as unknown as Record<string, unknown>,
      isError: job.status === 'failed',
    };
  }
}
