import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  PermissionGuard,
  RequirePermission,
} from '../auth/permission.guard.js';
import type { Template } from '../database/entities.js';
import {
  createTemplateSchema,
  previewSchema,
  templateIdSchema,
  updateTemplateSchema,
  type CreateTemplate,
  type Preview,
  type UpdateTemplate,
} from './templates.schemas.js';
import { TemplatesService } from './templates.service.js';

const toView = (t: Template) => ({
  id: t.id,
  name: t.name,
  storagePath: t.storagePath,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

/**
 * Any key can list, read and preview templates. Changing them takes the admin
 * key or a key with the `templates:write` permission.
 */
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  async list() {
    return (await this.templates.list()).map(toView);
  }

  @Get(':id')
  async get(@Param('id', { schema: templateIdSchema }) id: string) {
    return toView(await this.templates.get(id));
  }

  @Get(':id/source')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async source(@Param('id', { schema: templateIdSchema }) id: string) {
    return this.templates.source(await this.templates.get(id));
  }

  /** The values the template reads, for building a form, plus sample data. */
  @Get(':id/fields')
  fields(@Param('id', { schema: templateIdSchema }) id: string) {
    return this.templates.fields(id);
  }

  /** Fills HTML (saved or not) with data, without rendering it. */
  @Post('preview')
  @HttpCode(200)
  preview(@Body({ schema: previewSchema }) body: Preview) {
    return this.templates.preview(body);
  }

  @Post()
  @RequirePermission('templates:write')
  @UseGuards(PermissionGuard)
  async create(@Body({ schema: createTemplateSchema }) body: CreateTemplate) {
    return toView(await this.templates.create(body));
  }

  @Patch(':id')
  @RequirePermission('templates:write')
  @UseGuards(PermissionGuard)
  async update(
    @Param('id', { schema: templateIdSchema }) id: string,
    @Body({ schema: updateTemplateSchema }) body: UpdateTemplate,
  ) {
    return toView(await this.templates.update(id, body));
  }

  @Delete(':id')
  @RequirePermission('templates:write')
  @UseGuards(PermissionGuard)
  @HttpCode(204)
  async remove(@Param('id', { schema: templateIdSchema }) id: string) {
    await this.templates.remove(id);
  }
}
