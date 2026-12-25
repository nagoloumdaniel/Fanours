import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DEPS, type AppDeps } from './common/deps.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { AuthService } from './modules/auth/auth.service.js';
import { MfaController } from './modules/mfa/mfa.controller.js';
import { MfaService } from './modules/mfa/mfa.service.js';
import { AdminController } from './modules/rbac/admin.controller.js';
import { ApprovalService } from './modules/rbac/approval.service.js';
import { RbacGuard } from './modules/rbac/rbac.guard.js';
import { RbacService } from './modules/rbac/rbac.service.js';

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [AuthController, MfaController, AdminController],
      providers: [
        { provide: DEPS, useValue: deps },
        // Global : toute route exige une session complète, sauf annotation.
        { provide: APP_GUARD, useClass: AuthGuard },
        // Après AuthGuard : les permissions supposent une session résolue.
        { provide: APP_GUARD, useClass: RbacGuard },
        AuthService,
        RbacService,
        ApprovalService,
        MfaService,
      ],
    };
  }
}
