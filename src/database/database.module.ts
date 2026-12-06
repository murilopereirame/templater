import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Env } from '../config/env.js';
import { isWrongPassword, wrongPasswordHint } from './connection-error.js';
import { dataSourceOptions } from './data-source-options.js';
import { MigrateOnStart } from './migrate-on-start.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        ...dataSourceOptions({
          DATABASE_HOST: config.get('DATABASE_HOST'),
          DATABASE_PORT: config.get('DATABASE_PORT'),
          DATABASE_USER: config.get('DATABASE_USER'),
          DATABASE_PASSWORD: config.get('DATABASE_PASSWORD'),
          DATABASE_NAME: config.get('DATABASE_NAME'),
          DATABASE_SSL: config.get('DATABASE_SSL'),
        } as Env),
        // Keep retrying while Postgres starts, but stop on a wrong password.
        toRetry: (error: unknown) => {
          if (!isWrongPassword(error)) return true;
          new Logger('Database').error(
            wrongPasswordHint(config.get('DATABASE_USER')),
          );
          return false;
        },
      }),
    }),
  ],
  providers: [MigrateOnStart],
})
export class DatabaseModule {}
