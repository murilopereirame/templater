import { Module } from '@nestjs/common';
import { TemplatesModule } from '../templates/templates.module.js';
import { RenderController } from './render.controller.js';
import { RendererService } from './renderer.service.js';
import { TemplateEngine } from './template-engine.js';

@Module({
  imports: [TemplatesModule],
  controllers: [RenderController],
  providers: [RendererService, TemplateEngine],
  exports: [RendererService, TemplateEngine],
})
export class RenderModule {}
