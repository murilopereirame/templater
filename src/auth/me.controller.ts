import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from './principal.js';

/** Who the request's key belongs to: lets a client (the panel) adapt. */
@Controller('me')
export class MeController {
  @Get()
  me(@CurrentUser() user: Principal) {
    return {
      id: user.id,
      name: user.name,
      role: user.role,
      permissions: user.permissions,
    };
  }
}
