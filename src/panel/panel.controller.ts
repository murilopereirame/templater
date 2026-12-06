import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '@nestjs/authentication';
import type { Request, Response } from 'express';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { Env } from '../config/env.js';

/** The panel's files, copied next to this module by the build. */
const ROOT = join(import.meta.dirname, 'public');

const FILES: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'app.css': 'text/css; charset=utf-8',
};

/**
 * The page may only run its own script. Template previews are filled HTML in
 * a sandboxed frame without scripts; they inherit this policy, so styles,
 * images and fonts may come from anywhere a template points to.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https:",
  'img-src * data: blob:',
  'font-src https: data:',
  "connect-src 'self'",
  'frame-src blob:',
  'object-src blob:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * A static web panel to browse, edit and render templates. Public: the page
 * itself holds nothing, and every call it makes needs an API key.
 */
@Public()
@Controller('panel')
export class PanelController {
  private readonly enabled: boolean;

  constructor(config: ConfigService<Env, true>) {
    this.enabled = config.get('PANEL_ENABLED');
  }

  /** `/panel` and `/panel/` reach here; the page's relative links need the slash. */
  @Get()
  @Header('Content-Security-Policy', CSP)
  @Header('Cache-Control', 'no-cache')
  index(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.check();
    const [path, query] = req.originalUrl.split(/\?(.*)/s);
    if (!path.endsWith('/')) {
      // Relative, so it also works behind a proxy that adds a path prefix.
      res.redirect(301, `panel/${query ? `?${query}` : ''}`);
      return;
    }
    return this.file('index.html');
  }

  @Get(':file')
  @Header('Content-Security-Policy', CSP)
  @Header('Cache-Control', 'no-cache')
  asset(@Param('file') file: string) {
    return this.file(file);
  }

  private file(name: string) {
    this.check();
    const type = FILES[name];
    if (!type) throw new NotFoundException();
    return new StreamableFile(createReadStream(join(ROOT, name)), { type });
  }

  private check() {
    if (!this.enabled) throw new NotFoundException();
  }
}
