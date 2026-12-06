import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3Disk, StorageModule as NestStorageModule } from '@nestjs/storage';
import type { Env } from '../config/env.js';
import { storageWarnings } from './provider-checks.js';

/**
 * One S3-compatible bucket, two disks:
 * - `templates`: template files, kept until deleted (key prefix `templates/`)
 * - `results`: rendered files, deleted after RESULT_TTL_SECONDS (`results/`)
 */
@Module({
  imports: [
    NestStorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const logger = new Logger('Storage');
        for (const warning of storageWarnings({
          S3_ENDPOINT: config.get('S3_ENDPOINT'),
          S3_REGION: config.get('S3_REGION'),
          S3_ACCESS_KEY_ID: config.get('S3_ACCESS_KEY_ID'),
          S3_SECRET_ACCESS_KEY: config.get('S3_SECRET_ACCESS_KEY'),
        })) {
          logger.warn(warning);
        }
        const shared = {
          bucket: config.get('S3_BUCKET'),
          region: config.get('S3_REGION'),
          endpoint: config.get('S3_ENDPOINT'),
          forcePathStyle: config.get('S3_FORCE_PATH_STYLE'),
          credentials: {
            accessKeyId: config.get('S3_ACCESS_KEY_ID'),
            secretAccessKey: config.get('S3_SECRET_ACCESS_KEY'),
          },
        };
        return {
          default: 'templates',
          disks: {
            templates: new S3Disk({ ...shared, prefix: 'templates/' }),
            results: new S3Disk({ ...shared, prefix: 'results/' }),
          },
        };
      },
    }),
  ],
})
export class StorageModule {}
