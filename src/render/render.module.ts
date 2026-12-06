import { Module } from '@nestjs/common';
import { TemplatesModule } from '../templates/templates.module.js';
import { RenderPipeline } from './render-pipeline.js';
import { RendererService } from './renderer.service.js';
import { TemplateEngine } from './template-engine.js';

@Module({
  imports: [TemplatesModule],
  providers: [RendererService, TemplateEngine, RenderPipeline],
  exports: [RenderPipeline, TemplatesModule],
})
export class RenderModule {}
