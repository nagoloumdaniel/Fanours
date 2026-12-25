import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DEPS, type AppDeps } from './common/deps.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { AuthService } from './modules/auth/auth.service.js';

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [AuthController],
      providers: [
        { provide: DEPS, useValue: deps },
        // Global : toute route exige une session complète, sauf annotation.
        { provide: APP_GUARD, useClass: AuthGuard },
        AuthService,
      ],
    };
  }
}
