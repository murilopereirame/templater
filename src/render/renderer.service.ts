import {
  BadRequestException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chromium, errors, type Browser, type Page } from 'playwright-core';
import sharp from 'sharp';
import type { Env } from '../config/env.js';
import type { OutputFormat, RenderOptions } from './render.schemas.js';
import { Semaphore } from './semaphore.js';

export interface RenderedFile {
  body: Buffer;
  contentType: string;
  extension: OutputFormat;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const CONTENT_TYPES: Record<OutputFormat, string> = {
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** Turns filled HTML into PNG, WebP or PDF with headless Chromium. */
@Injectable()
export class RendererService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RendererService.name);
  private readonly slots: Semaphore;
  private browser?: Promise<Browser>;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.slots = new Semaphore(config.get('RENDER_CONCURRENCY'));
  }

  render(html: string, options: RenderOptions): Promise<RenderedFile> {
    this.checkDimensions(options);
    const timeout = this.config.get('RENDER_TIMEOUT_MS');
    return this.slots.run(async () => {
      const browser = await this.getBrowser();
      const context = await browser.newContext({
        deviceScaleFactor: options.format === 'pdf' ? 1 : options.scale,
        viewport: {
          width: options.width ?? this.config.get('RENDER_DEFAULT_WIDTH'),
          height: options.height ?? 600,
        },
      });
      context.setDefaultTimeout(timeout);
      try {
        if (!this.config.get('RENDER_ALLOW_NETWORK')) {
          await context.route(/^https?:|^wss?:|^ftp:|^file:/, (route) =>
            route.abort('blockedbyclient'),
          );
        }
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: 'load', timeout });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        return await this.capture(page, options);
      } catch (error) {
        if (error instanceof errors.TimeoutError) {
          throw new GatewayTimeoutException(
            `Rendering took longer than ${timeout} ms`,
          );
        }
        throw error;
      } finally {
        await context.close().catch(() => undefined);
      }
    });
  }

  /**
   * Starts Chromium with the app, so the first render doesn't pay for the
   * launch (a few seconds on a cold machine). A failure here isn't fatal: it
   * is logged, and the next render tries again.
   */
  async onApplicationBootstrap() {
    await this.getBrowser().catch(() => undefined);
  }

  async onApplicationShutdown() {
    const browser = await this.browser?.catch(() => undefined);
    await browser?.close();
  }

  private async capture(
    page: Page,
    options: RenderOptions,
  ): Promise<RenderedFile> {
    const box = await this.measure(page, options);
    const result = (body: Buffer, format: OutputFormat) => ({
      body,
      contentType: CONTENT_TYPES[format],
      extension: format,
    });

    if (options.format === 'pdf') {
      await page.emulateMedia({ media: 'screen' });
      const size = options.pageSize
        ? { format: options.pageSize, landscape: options.landscape }
        : {
            // The content from the page's origin, on one page.
            width: `${box.x + box.width}px`,
            height: `${box.y + box.height + 1}px`,
          };
      const pdf = await page.pdf({
        ...size,
        printBackground: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
      });
      return result(pdf, 'pdf');
    }

    const png = await page.screenshot({
      type: 'png',
      fullPage: true,
      clip: box,
      omitBackground: options.transparent,
    });
    if (options.format === 'png') return result(png, 'png');
    const webp = await sharp(png)
      .webp({ quality: options.quality, alphaQuality: 100 })
      .toBuffer();
    return result(webp, 'webp');
  }

  /** The area to capture, in CSS pixels. */
  private async measure(page: Page, options: RenderOptions): Promise<Box> {
    const max = this.config.get('RENDER_MAX_DIMENSION');
    if (options.width && options.height) {
      return { x: 0, y: 0, width: options.width, height: options.height };
    }
    // Crop to the union of the body's elements, so with no width a
    // 600px card comes out 600px wide and not the viewport's width.
    const content = await page.evaluate(() => {
      const rects = Array.from(document.body?.children ?? [])
        .filter(
          (el) => !['SCRIPT', 'STYLE', 'LINK', 'META'].includes(el.tagName),
        )
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      if (!rects.length) return null;
      const left = Math.min(...rects.map((r) => r.left)) + window.scrollX;
      const top = Math.min(...rects.map((r) => r.top)) + window.scrollY;
      const right = Math.max(...rects.map((r) => r.right)) + window.scrollX;
      const bottom = Math.max(...rects.map((r) => r.bottom)) + window.scrollY;
      return { left, top, right, bottom };
    });
    if (!content) {
      const size = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      }));
      return {
        x: 0,
        y: 0,
        width: Math.min(options.width ?? size.width, max),
        height: Math.min(size.height, max),
      };
    }
    if (options.width) {
      // Width given: that width from the left edge, down to the content's end.
      return {
        x: 0,
        y: 0,
        width: options.width,
        height: Math.min(Math.ceil(content.bottom), max),
      };
    }
    const x = Math.max(0, Math.floor(content.left));
    if (options.height) {
      // Height given: the content's width, that height from the top edge.
      return {
        x,
        y: 0,
        width: Math.min(Math.ceil(content.right) - x, max),
        height: options.height,
      };
    }
    const y = Math.max(0, Math.floor(content.top));
    return {
      x,
      y,
      width: Math.min(Math.ceil(content.right) - x, max),
      height: Math.min(Math.ceil(content.bottom) - y, max),
    };
  }

  private checkDimensions(options: RenderOptions) {
    const max = this.config.get('RENDER_MAX_DIMENSION');
    for (const key of ['width', 'height'] as const) {
      const value = options[key];
      if (value !== undefined && value > max) {
        throw new BadRequestException(`${key} must be at most ${max}`);
      }
    }
  }

  private getBrowser(): Promise<Browser> {
    if (!this.browser) {
      const launching = chromium
        .launch({
          executablePath: this.config.get('CHROMIUM_PATH'),
          args: ['--disable-dev-shm-usage', '--font-render-hinting=none'],
        })
        .then((browser) => {
          browser.on('disconnected', () => {
            this.logger.warn('Chromium exited; relaunching on next render');
            if (this.browser === launching) this.browser = undefined;
          });
          return browser;
        });
      launching.catch((error) => {
        this.logger.error('Cannot launch Chromium', error);
        if (this.browser === launching) this.browser = undefined;
      });
      this.browser = launching;
    }
    return this.browser;
  }
}
