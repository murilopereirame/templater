import { ConsoleLogger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    logger: new ConsoleLogger({
      json: process.env.NODE_ENV === 'production',
      redact: ['authorization', 'password', 'key'],
    }),
  });
  // Room for a template upload (TEMPLATE_MAX_BYTES, JSON-escaped) or render data.
  app.useBodyParser('json', { limit: process.env.BODY_LIMIT ?? '5mb' });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();

  const server = app.getHttpServer();
  // Outlive the load balancer's idle timeout (Swarm's ingress, a proxy).
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
await bootstrap();
