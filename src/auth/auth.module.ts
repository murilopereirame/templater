import { Global, Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiKey } from '../database/entities.js';
import { AdminKeyAuth } from './admin-key.auth.js';
import { AdminOnlyGuard } from './admin-only.guard.js';
import { ApiKeyAuth } from './api-key.auth.js';
import { MeController } from './me.controller.js';
import { PermissionGuard } from './permission.guard.js';
import './principal.js';

/**
 * Every route needs `Authorization: Bearer <key>` unless marked `@Public()`.
 * The key is either ADMIN_API_KEY (the admin account) or a client API key.
 */
@Global()
@Module({
  imports: [
    AuthenticationModule.forRoot({}),
    TypeOrmModule.forFeature([ApiKey]),
  ],
  controllers: [MeController],
  providers: [AdminKeyAuth, ApiKeyAuth, AdminOnlyGuard, PermissionGuard],
  exports: [AdminKeyAuth, ApiKeyAuth, AdminOnlyGuard, PermissionGuard],
})
export class AuthModule {}
