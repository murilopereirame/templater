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
import { AdminOnlyGuard } from '../auth/admin-only.guard.js';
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

/** Any key can list and read templates; only the admin changes them. */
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
  @UseGuards(AdminOnlyGuard)
  async create(@Body({ schema: createTemplateSchema }) body: CreateTemplate) {
    return toView(await this.templates.create(body));
  }

  @Patch(':id')
  @UseGuards(AdminOnlyGuard)
  async update(
    @Param('id', { schema: templateIdSchema }) id: string,
    @Body({ schema: updateTemplateSchema }) body: UpdateTemplate,
  ) {
    return toView(await this.templates.update(id, body));
  }

  @Delete(':id')
  @UseGuards(AdminOnlyGuard)
  @HttpCode(204)
  async remove(@Param('id', { schema: templateIdSchema }) id: string) {
    await this.templates.remove(id);
  }
}
