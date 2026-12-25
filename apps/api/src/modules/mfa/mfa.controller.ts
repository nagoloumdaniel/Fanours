import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf, reply } from '../../common/http.js';
import { authOf, startSession } from '../auth/auth.controller.js';
import { Access, csrfToken } from '../auth/auth.guard.js';
import { statusOutput } from '../auth/contracts.js';
import { setSessionCookie } from '../auth/cookie.js';
import * as contract from './contracts.js';
import { MfaService } from './mfa.service.js';

@Controller('v1/mfa')
export class MfaController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(MfaService) private readonly mfa: MfaService,
  ) {}

  private client(request: Request) {
    return clientOf(request, this.deps.config.logHashKey);
  }

  @Access('enrollment')
  @Post('enroll')
  @HttpCode(200)
  async enroll(@Body() body: unknown, @Req() request: Request) {
    const { password, enrollmentToken } = contract.enrollInput.parse(body);
    const enrollment = await this.mfa.startEnrollment(authOf(request), password, enrollmentToken);
    return reply(request, contract.enrollmentOutput, enrollment);
  }

  @Access('enrollment')
  @Post('enroll/confirm')
  @HttpCode(200)
  async confirm(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { code } = contract.codeInput.parse(body);
    const { session, recoveryCodes } = await this.mfa.confirmEnrollment(
      authOf(request),
      code,
      this.client(request),
    );
    setSessionCookie(response, this.deps.config, session.token, session.maxAgeMs);
    return reply(request, contract.recoveryOutput, {
      state: 'authenticated',
      csrfToken: csrfToken(this.deps.config.sessionSecret, session.tokenHash),
      recoveryCodes,
    });
  }

  @Access('pending')
  @Post('challenge')
  @HttpCode(200)
  async challenge(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { code } = contract.codeInput.parse(body);
    const session = await this.mfa.challenge(authOf(request), code, this.client(request));
    return startSession(this.deps, request, response, session);
  }

  @Access('pending')
  @Post('recover')
  @HttpCode(200)
  async recover(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { code } = contract.codeInput.parse(body);
    const session = await this.mfa.recover(authOf(request), code, this.client(request));
    return startSession(this.deps, request, response, session);
  }

  @Post('elevate')
  @HttpCode(200)
  async elevate(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { code } = contract.codeInput.parse(body);
    const session = await this.mfa.elevate(authOf(request), code, this.client(request));
    return startSession(this.deps, request, response, session);
  }

  @Post('disable')
  @HttpCode(200)
  async disable(@Body() body: unknown, @Req() request: Request) {
    const { password, code } = contract.disableInput.parse(body);
    await this.mfa.disable(authOf(request), password, code, this.client(request));
    return reply(request, statusOutput('mfa_disabled'), { status: 'mfa_disabled' });
  }
}
