import { Controller, Get, Inject, Req } from '@nestjs/common';
import { ROLES } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { RequireStaff } from './rbac.guard.js';
import { RbacService } from './rbac.service.js';

const sessionOutput = z.strictObject({
  userId: z.uuid(),
  roles: z.array(z.enum(ROLES)),
  permissions: z.array(z.string()),
});

@Controller('v1/admin')
export class AdminController {
  constructor(@Inject(RbacService) private readonly rbac: RbacService) {}

  @RequireStaff()
  @Get('session')
  async session(@Req() request: Request) {
    const auth = authOf(request);
    return reply(request, sessionOutput, {
      userId: auth.userId,
      roles: [...auth.roles],
      permissions: [...(await this.rbac.permissionsOf(auth))].sort(),
    });
  }
}
