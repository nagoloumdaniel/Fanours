import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { clientOf, reply } from '../../common/http.js';
import { Access, csrfToken } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import * as contract from './contracts.js';
import { clearSessionCookie, setSessionCookie } from './cookie.js';
import type { NewSession, SessionContext } from './sessions.js';

export function authOf(request: Request): SessionContext {
  if (!request.auth) throw new ApiError('unauthenticated');
  return request.auth;
}

/** Pose le cookie d'une nouvelle session et renvoie son état. */
export function startSession(
  deps: AppDeps,
  request: Request,
  response: Response,
  created: NewSession,
) {
  setSessionCookie(response, deps.config, created.token, created.maxAgeMs);
  return reply(request, contract.sessionStartOutput, {
    state: created.state,
    csrfToken: csrfToken(deps.config.sessionSecret, created.tokenHash),
  });
}

@Controller('v1/auth')
export class AuthController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private client(request: Request) {
    return clientOf(request, this.deps.config.logHashKey);
  }

  @Access('public')
  @Post('signup')
  @HttpCode(202)
  async signUp(@Body() body: unknown, @Req() request: Request) {
    await this.auth.signUp(contract.signUpInput.parse(body), this.client(request));
    return reply(request, contract.statusOutput('verification_sent'), {
      status: 'verification_sent',
    });
  }

  @Access('public')
  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Body() body: unknown, @Req() request: Request) {
    await this.auth.verifyEmail(contract.verifyEmailInput.parse(body), this.client(request));
    return reply(request, contract.statusOutput('verified'), { status: 'verified' });
  }

  @Access('public')
  @Post('verify-email/resend')
  @HttpCode(202)
  async resend(@Body() body: unknown, @Req() request: Request) {
    const { email } = contract.emailInput.parse(body);
    await this.auth.resendVerification(email, this.client(request));
    return reply(request, contract.statusOutput('verification_sent'), {
      status: 'verification_sent',
    });
  }

  @Access('public')
  @Post('signin')
  @HttpCode(200)
  async signIn(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { email, password } = contract.signInInput.parse(body);
    const created = await this.auth.signIn(email, password, this.client(request));
    return startSession(this.deps, request, response, created);
  }

  @Access('pending')
  @Post('signout')
  @HttpCode(204)
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.signOut(authOf(request), this.client(request));
    clearSessionCookie(response, this.deps.config);
  }

  @Access('pending')
  @Get('session')
  current(@Req() request: Request) {
    const auth = authOf(request);
    return reply(request, contract.sessionOutput, {
      user: {
        id: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        locale: auth.locale,
        emailVerified: auth.emailVerified,
        mfaEnabled: auth.mfaEnabled,
      },
      roles: [...auth.roles],
      state: auth.state,
      csrfToken: csrfToken(this.deps.config.sessionSecret, auth.tokenHash),
    });
  }

  @Get('sessions')
  async sessions(@Req() request: Request) {
    const sessions = await this.auth.listSessions(authOf(request));
    return reply(request, contract.sessionListOutput, { sessions });
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revoke(@Param('id') id: string, @Req() request: Request) {
    const parsed = contract.sessionIdInput.parse(id);
    await this.auth.revokeSession(authOf(request), parsed, this.client(request));
  }

  @Delete('sessions')
  @HttpCode(204)
  async revokeOthers(@Req() request: Request) {
    await this.auth.revokeOtherSessions(authOf(request), this.client(request));
  }

  @Access('public')
  @Post('password/forgot')
  @HttpCode(202)
  async forgot(@Body() body: unknown, @Req() request: Request) {
    const { email } = contract.emailInput.parse(body);
    await this.auth.forgotPassword(email, this.client(request));
    return reply(request, contract.statusOutput('reset_sent'), { status: 'reset_sent' });
  }

  @Access('public')
  @Post('password/reset')
  @HttpCode(200)
  async reset(@Body() body: unknown, @Req() request: Request) {
    const { token, password } = contract.resetPasswordInput.parse(body);
    await this.auth.resetPassword(token, password, this.client(request));
    return reply(request, contract.statusOutput('password_reset'), { status: 'password_reset' });
  }

  @Post('password/change')
  @HttpCode(200)
  async change(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = contract.changePasswordInput.parse(body);
    const created = await this.auth.changePassword(
      authOf(request),
      input.currentPassword,
      input.newPassword,
      this.client(request),
    );
    return startSession(this.deps, request, response, created);
  }
}
