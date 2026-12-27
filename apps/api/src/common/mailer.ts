import { createTranslator, isLocale, localeToRoute, DEFAULT_LOCALE } from '@fanours/i18n';
import { randomUUID } from 'node:crypto';
import type { SendEmail } from '@fanours/mail';
import type { Logger } from '@fanours/observability';

export type MailKind =
  | 'email_verification'
  | 'password_reset'
  | 'account_exists'
  | 'password_changed'
  | 'email_change'
  | 'email_changed'
  | 'mfa_changed';

export interface MailMessage {
  readonly kind: MailKind;
  readonly to: string;
  readonly locale: string;
  readonly subject: string;
  readonly text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

const KEYS = {
  email_verification: { name: 'verify', path: 'verify-email' },
  password_reset: { name: 'reset', path: 'reset-password' },
  account_exists: { name: 'exists', path: null },
  password_changed: { name: 'changed', path: null },
  email_change: { name: 'emailChange', path: 'account/email' },
  email_changed: { name: 'emailChanged', path: null },
  mfa_changed: { name: 'mfaChanged', path: null },
} as const;

export function composeMail(
  kind: MailKind,
  to: string,
  language: string,
  appBaseUrl: string,
  secrets: { token?: string; code?: string } = {},
): MailMessage {
  const locale = isLocale(language) ? language : DEFAULT_LOCALE;
  const t = createTranslator(locale);
  const { name, path } = KEYS[kind];
  // Fragment : le jeton n'apparaît ni dans les journaux serveur ni dans le referrer.
  const url =
    path === null
      ? ''
      : new URL(`/${localeToRoute(locale)}/${path}#token=${secrets.token ?? ''}`, appBaseUrl).href;
  return {
    kind,
    to,
    locale,
    subject: t(`auth.${name}.email.subject`),
    text: t(`auth.${name}.email.body`, { url, code: secrets.code ?? '' }),
  };
}

/**
 * Ces messages portent des jetons : ils ne sont pas écrits dans la file en base.
 * shortcut: reprises en mémoire seulement, un arrêt du processus perd le message ;
 * file chiffrée si la perte se constate.
 */
export function providerMailer(send: SendEmail): Mailer {
  return { send: (message) => send(message, randomUUID()) };
}

/** Local et test sans dossier de messages : rien ne part. Le contenu n'est jamais journalisé. */
export function unconfiguredMailer(logger: Logger): Mailer {
  return {
    send: ({ kind }) => {
      logger.warn({ event: 'mail.not_sent', kind }, 'aucun fournisseur d’e-mail configuré');
      return Promise.resolve();
    },
  };
}
