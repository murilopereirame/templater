import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import Handlebars from 'handlebars';

const CACHE_SIZE = 200;

/**
 * Fills templates with Handlebars. Each template is compiled once per version
 * (its `updatedAt`) and kept in a small LRU cache.
 */
@Injectable()
export class TemplateEngine {
  private readonly handlebars = Handlebars.create();
  private readonly cache = new Map<string, Handlebars.TemplateDelegate>();

  async fill(
    key: { id: string; updatedAt: Date },
    source: () => Promise<string>,
    data: Record<string, unknown>,
  ): Promise<string> {
    const cacheKey = `${key.id}@${key.updatedAt.getTime()}`;
    let compiled = this.cache.get(cacheKey);
    if (compiled) {
      this.cache.delete(cacheKey); // re-insert: most recently used last
    } else {
      compiled = this.compile(await source());
    }
    this.cache.set(cacheKey, compiled);
    if (this.cache.size > CACHE_SIZE) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    try {
      return compiled(data);
    } catch (error) {
      throw new UnprocessableEntityException(
        `Template error: ${(error as Error).message}`,
      );
    }
  }

  private compile(source: string) {
    try {
      // compile() is lazy: parse first, so syntax errors surface here.
      this.handlebars.parse(source);
      return this.handlebars.compile(source);
    } catch (error) {
      throw new UnprocessableEntityException(
        `Template error: ${(error as Error).message}`,
      );
    }
  }
}
