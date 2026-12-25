import { Controller, Get, type ExecutionContext, type Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '../common/deps.js';
import { RbacGuard } from '../modules/rbac/rbac.guard.js';
import type { RbacService } from '../modules/rbac/rbac.service.js';

const noop = () => undefined;

/** Applique les décorateurs de route sans syntaxe de classe annotée. */
function route(prefix: string | string[], path: string | string[]) {
  class Fake {
    handler = noop;
  }
  const handler = () => undefined;
  Controller(prefix as string)(Fake);
  Get(path)(Fake.prototype, 'handler', { value: handler });
  return { type: Fake as Type, handler };
}

async function checksStaff(prefix: string | string[], path: string | string[]) {
  const assertStaff = vi.fn(() => Promise.resolve());
  const guard = new RbacGuard(
    {
      config: { logHashKey: 'k'.repeat(32) },
      redis: { eval: () => Promise.resolve(0) },
    } as unknown as AppDeps,
    new Reflector(),
    { assertStaff } as unknown as RbacService,
  );
  const { type, handler } = route(prefix, path);
  const request = { auth: { userId: 'u' }, ip: '192.0.2.1', correlationId: 't', get: noop };
  await guard.canActivate({
    getClass: () => type,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext);
  return assertStaff.mock.calls.length > 0;
}

describe('refus par défaut sous v1/admin', () => {
  it.each([
    ['v1/admin', 'x'],
    ['v1', 'admin/x'],
    ['v1/', '/admin'],
    ['/', 'v1/admin/x'],
    ['v1', ['public', 'admin/x']],
    [['v2', 'v1'], 'admin'],
  ])('couvre %j + %j', async (prefix, path) => {
    expect(await checksStaff(prefix, path)).toBe(true);
  });

  it('laisse les autres routes', async () => {
    expect(await checksStaff('v1', 'administration')).toBe(false);
    expect(await checksStaff('v1/auth', 'me')).toBe(false);
  });
});
