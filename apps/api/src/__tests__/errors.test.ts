import type { ArgumentsHost } from '@nestjs/common';
import { createLogger } from '@fanours/observability';
import { describe, expect, it } from 'vitest';
import { ApiErrorFilter } from '../common/errors.js';
import { signInInput, signUpInput } from '../modules/auth/contracts.js';

function logOf(error: unknown): string {
  const lines: string[] = [];
  const logger = createLogger('api', 'test', 'k'.repeat(32), {
    write: (line: string) => void lines.push(line),
  });
  const response = { setHeader: () => response, status: () => response, json: () => response };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ correlationId: 'c' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  new ApiErrorFilter(logger).catch(error, host);
  return lines.join('');
}

describe('journal des erreurs', () => {
  it('ne garde que le nom et le code SQL, jamais les paramètres', () => {
    const cause = Object.assign(new Error('duplicate key (a@b.test)'), { code: '23505' });
    const error = new Error(
      'Failed query: insert into "user"\nparams: a@b.test,$argon2id$v=19$secret',
      { cause },
    );
    const log = logOf(error);
    expect(log).toContain('23505');
    expect(log).toContain('request.failed');
    expect(log).not.toMatch(/argon2|params|a@b\.test|insert into/);
  });
});

describe('caractère nul', () => {
  const password = 'un mot de passe solide';

  it('est refusé avant d’atteindre PostgreSQL', () => {
    const base = { email: 'a@b.test', password };
    for (const input of [
      { ...base, displayName: 'a\u0000b' },
      { ...base, password: `${password}\u0000` },
      { ...base, email: 'a\u0000@b.test' },
    ]) {
      expect(signUpInput.safeParse(input).success).toBe(false);
    }
    expect(signInInput.safeParse({ ...base, password: '\u0000' }).success).toBe(false);
    expect(signUpInput.safeParse(base).success).toBe(true);
  });
});
