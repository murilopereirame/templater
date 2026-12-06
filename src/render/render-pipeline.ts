import { Injectable } from '@nestjs/common';
import { TemplatesService } from '../templates/templates.service.js';
import type { RenderRequest } from './render.schemas.js';
import { RendererService, type RenderedFile } from './renderer.service.js';
import { TemplateEngine } from './template-engine.js';

export interface PipelineResult extends RenderedFile {
  /** Download name, with extension. */
  filename: string;
}

/** Template id + data + options in, finished file out. Sync and async share it. */
@Injectable()
export class RenderPipeline {
  constructor(
    private readonly templates: TemplatesService,
    private readonly engine: TemplateEngine,
    private readonly renderer: RendererService,
  ) {}

  async run(request: RenderRequest): Promise<PipelineResult> {
    const template = await this.templates.get(request.templateId);
    const html = await this.engine.fill(
      template,
      () => this.templates.source(template),
      request.data,
    );
    const file = await this.renderer.render(html, request);
    return {
      ...file,
      filename: `${request.filename ?? template.name}.${file.extension}`,
    };
  }
}
