import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { Env } from '../config/env.js';
import { runMigrations } from './run-migrations.js';

/**
 * Brings the schema up to date before the app takes requests, so a deploy
 * needs no separate migrate step. Off with DATABASE_MIGRATE_ON_START=false.
 */
@Injectable()
export class MigrateOnStart implements OnModuleInit {
  private readonly logger = new Logger('Database');

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onModuleInit() {
    if (!this.config.get('DATABASE_MIGRATE_ON_START')) return;
    const applied = await runMigrations(this.dataSource);
    this.logger.log(
      applied.length
        ? `Applied migrations: ${applied.join(', ')}`
        : 'Database is up to date',
    );
  }
}
