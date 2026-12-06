import {
  Body,
  Controller,
  HttpCode,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { TemplatesService } from '../templates/templates.service.js';
import { renderRequestSchema, type RenderRequest } from './render.schemas.js';
import { RendererService } from './renderer.service.js';
import { TemplateEngine } from './template-engine.js';

@Controller('render')
export class RenderController {
  constructor(
    private readonly templates: TemplatesService,
    private readonly engine: TemplateEngine,
    private readonly renderer: RendererService,
  ) {}

  /** Fills the template, renders it, and answers with the file to download. */
  @Post()
  @HttpCode(200)
  async render(@Body({ schema: renderRequestSchema }) body: RenderRequest) {
    const template = await this.templates.get(body.templateId);
    const html = await this.engine.fill(
      template,
      () => this.templates.source(template),
      body.data,
    );
    const file = await this.renderer.render(html, body);
    const filename = `${body.filename ?? template.name}.${file.extension}`;
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.body.length,
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
