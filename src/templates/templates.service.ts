import {
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import Handlebars from 'handlebars';
import { randomUUID } from 'node:crypto';
import { QueryFailedError, Repository } from 'typeorm';
import type { Env } from '../config/env.js';
import { Template } from '../database/entities.js';
import { sampleData, templateFields } from './template-fields.js';
import type {
  CreateTemplate,
  Preview,
  UpdateTemplate,
} from './templates.schemas.js';

const UNIQUE_VIOLATION = '23505';

const isUniqueViolation = (error: unknown) =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code ===
    UNIQUE_VIOLATION;

/**
 * Templates: the row (id, name, storage path) lives in Postgres, the HTML in
 * object storage under `templates/<id>.hbs`.
 */
@Injectable()
export class TemplatesService {
  private readonly maxBytes: number;

  constructor(
    @InjectRepository(Template)
    private readonly templates: Repository<Template>,
    @InjectDisk('templates') private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.maxBytes = config.get('TEMPLATE_MAX_BYTES');
  }

  list() {
    return this.templates.find({ order: { name: 'ASC' } });
  }

  async get(id: string) {
    const template = await this.templates.findOneBy({ id });
    if (!template) throw new NotFoundException(`Template ${id} not found`);
    return template;
  }

  async source(template: Template) {
    return this.disk.getText(template.storagePath);
  }

  async create({ name, html }: CreateTemplate) {
    this.checkSize(html);
    const id = randomUUID();
    const storagePath = `${id}.hbs`;
    await this.putHtml(storagePath, html);
    try {
      return await this.templates.save(
        this.templates.create({ id, name, storagePath }),
      );
    } catch (error) {
      await this.disk.delete(storagePath);
      if (isUniqueViolation(error)) {
        throw new ConflictException(`A template named ${name} exists`);
      }
      throw error;
    }
  }

  async update(id: string, { name, html }: UpdateTemplate) {
    const template = await this.get(id);
    if (html !== undefined) {
      this.checkSize(html);
      await this.putHtml(template.storagePath, html);
    }
    try {
      // Always bump updated_at: it keys the compiled-template cache.
      await this.templates.update(
        { id },
        { ...(name !== undefined && { name }), updatedAt: new Date() },
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`A template named ${name} exists`);
      }
      throw error;
    }
    return this.get(id);
  }

  async remove(id: string) {
    const template = await this.get(id);
    const result = await this.templates.delete({ id });
    if (!result.affected) throw new NotFoundException();
    await this.disk.delete(template.storagePath);
  }

  /** The values the template reads, and example data in that shape. */
  async fields(id: string) {
    return this.describe(await this.source(await this.get(id)));
  }

  /**
   * Fills HTML that may not be saved yet. Only Handlebars runs here, not
   * Chromium: the panel shows the result in a sandboxed frame.
   */
  preview({ html, data }: Preview) {
    this.checkSize(html);
    const described = this.describe(html);
    try {
      return { html: Handlebars.create().compile(html)(data), ...described };
    } catch (error) {
      throw templateError(error);
    }
  }

  private describe(html: string) {
    try {
      const fields = templateFields(html);
      return { fields, sample: sampleData(fields) };
    } catch (error) {
      throw templateError(error);
    }
  }

  private checkSize(html: string) {
    if (Buffer.byteLength(html) > this.maxBytes) {
      throw new PayloadTooLargeException(
        `Templates are limited to ${this.maxBytes} bytes`,
      );
    }
  }

  private putHtml(path: string, html: string) {
    return this.disk.put(path, html, {
      contentType: 'text/x-handlebars-template; charset=utf-8',
    });
  }
}

const templateError = (error: unknown) =>
  new UnprocessableEntityException(
    `Template error: ${(error as Error).message}`,
  );
