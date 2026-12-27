import { API_ERROR_CODES } from '@fanours/contracts';
import { DICTIONARIES, SUPPORTED_LOCALES, type MessageKey } from '@fanours/i18n';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../common/config.js';
import { composeMail } from '../common/mailer.js';
import { assertStorable } from '../modules/business/files.js';
import { sessionCookieName } from '../modules/auth/cookie.js';

describe('messages', () => {
  it('traduit chaque code d’erreur dans chaque langue', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const code of API_ERROR_CODES) {
        expect(
          DICTIONARIES[locale][`error.${code}` as MessageKey],
          `${locale} ${code}`,
        ).toBeTruthy();
      }
    }
  });

  it('met le jeton dans le fragment du lien, dans la langue du compte', () => {
    const mail = composeMail('password_reset', 'a@b.test', 'zh-CN', 'https://shop.test', {
      token: 'abc',
    });
    expect(mail.text).toContain('https://shop.test/zh-cn/reset-password#token=abc');
  });
});

describe('cookie de session', () => {
  it('porte le préfixe __Host- dès que Secure est actif', () => {
    const named = (appEnv: AppConfig['appEnv']) => sessionCookieName({ appEnv } as AppConfig);
    expect(named('production')).toBe('__Host-fanours_sid');
    expect(named('staging')).toBe('__Host-fanours_sid');
    expect(named('local')).toBe('fanours_sid');
  });
});

describe('justificatif non analysé', () => {
  it.each(['staging', 'production'] as const)('est refusé en %s sans accord écrit', (appEnv) => {
    expect(() => assertStorable({ appEnv }, 'not_scanned')).toThrow();
    expect(() => assertStorable({ appEnv }, 'clean')).not.toThrow();
    const accepted = { appEnv, allowUnscannedUploads: true };
    expect(() => assertStorable(accepted, 'not_scanned')).not.toThrow();
    expect(() => assertStorable(accepted, 'infected')).toThrow();
  });

  it.each(['local', 'test'] as const)('reste accepté en %s', (appEnv) => {
    expect(() => assertStorable({ appEnv }, 'not_scanned')).not.toThrow();
  });
});
