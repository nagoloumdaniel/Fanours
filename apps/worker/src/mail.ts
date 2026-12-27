// E-mails de commande : rendus ici, envoyés par le seul canal disponible.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Env } from '@fanours/config';
import type { EmailJob } from '@fanours/db';
import {
  createTranslator,
  DEFAULT_LOCALE,
  formatMoney,
  isLocale,
  localeToRoute,
  type MessageKey,
} from '@fanours/i18n';
import { resendSender } from '@fanours/mail';
import type { Logger } from '@fanours/observability';

export interface Mail {
  /** Identifie la livraison : la même à chaque reprise, le fournisseur n'envoie qu'une fois. */
  readonly key: string;
  readonly kind: string;
  readonly to: string;
  readonly locale: string;
  readonly subject: string;
  readonly text: string;
}

export type Send = (mail: Mail) => Promise<void>;

export function composeOrderMail(job: EmailJob, appBaseUrl: string): Mail {
  const locale = isLocale(job.locale) ? job.locale : DEFAULT_LOCALE;
  const t = createTranslator(locale);
  const { orderId, orderNumber, amountMinor, currency, path, reference, message } = job.payload as {
    orderId?: string;
    orderNumber?: string;
    amountMinor?: number;
    currency?: string;
    /** Messages hors commande : la page à ouvrir et la référence à citer. */
    path?: string;
    reference?: string;
    /** Réponse du support, écrite par l'équipe. */
    message?: string;
  };
  const page = path ?? `commandes/${orderId}`;
  const values = {
    number: reference ?? orderNumber ?? '',
    message: message ?? '',
    amount: currency ? formatMoney(amountMinor!, currency, locale) : '',
    // Page authentifiée : le lien seul ne donne accès à rien.
    url: new URL(`/${localeToRoute(locale)}/${page}`, appBaseUrl).href,
  };
  return {
    key: `delivery/${job.id}`,
    kind: job.templateKey,
    to: job.toEmail,
    locale,
    subject: t(`mail.${job.templateKey}.subject` as MessageKey, values),
    text: t(`mail.${job.templateKey}.body` as MessageKey, values),
  };
}

/**
 * En staging et production, Resend. En local et en test, un fichier par message ;
 * sans dossier, l'envoi échoue, le message finit en `dead` et se réémet.
 */
export function mailerFor(
  env: Pick<Env, 'APP_ENV' | 'EMAIL_API_KEY' | 'EMAIL_FROM'>,
  directory: string | undefined,
): Send {
  if (env.APP_ENV === 'staging' || env.APP_ENV === 'production') {
    // Un seul essai : la file porte les reprises, et la transaction reste courte.
    const send = resendSender({ apiKey: env.EMAIL_API_KEY, from: env.EMAIL_FROM, attempts: 1 });
    return (mail) => send(mail, mail.key);
  }
  if (!directory) return () => Promise.reject(new Error('mailer_unconfigured'));
  return async (mail) => {
    await mkdir(directory, { recursive: true });
    const name = `${Date.now()}-${process.hrtime.bigint()}-${mail.kind}.json`;
    await writeFile(join(directory, name), JSON.stringify(mail, null, 2));
  };
}

/** La file garde l'échec sans le dire : il est journalisé ici, avec le nom seul. */
export function logged(send: Send, logger: Pick<Logger, 'error'>): Send {
  return async (mail) => {
    try {
      await send(mail);
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown';
      logger.error({ event: 'mail.failed', kind: mail.kind, error: name }, 'envoi impossible');
      throw error;
    }
  };
}
