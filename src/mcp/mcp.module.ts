import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { McpModule as NestMcpModule } from '@nestjs/mcp';
import type { Env } from '../config/env.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { TemplaterTools } from './templater.tools.js';

/**
 * MCP server on /mcp (Streamable HTTP; streams progress as server-sent events).
 * Stateless, so any replica serves any request. Authenticated by the global
 * guard like every other route: `Authorization: Bearer <api key>`.
 */
@Module({
  imports: [
    NestMcpModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const origins = config.get('MCP_ALLOWED_ORIGINS');
        return {
          name: 'templater',
          version: '1.0.0',
          instructions:
            'Renders stored HTML templates to PNG, WebP or PDF. Call list_templates, read a ' +
            'template with get_template to learn which data it expects, then render_template.',
          http: origins.length ? { allowedOrigins: origins } : {},
        };
      },
    }),
    TemplatesModule,
    JobsModule,
  ],
  providers: [TemplaterTools],
})
export class McpModule {}
