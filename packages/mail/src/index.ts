// Envoi par l'API Resend. Aucune erreur ne recopie l'adresse, le contenu ni la clé.
import { setTimeout as sleep } from 'node:timers/promises';

export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface ResendOptions {
  readonly apiKey: string;
  /** Adresse d'expédition sur un domaine vérifié chez Resend. */
  readonly from: string;
  readonly baseUrl?: string;
  /** Essais au total, avec la même clé d'idempotence. */
  readonly attempts?: number;
  readonly timeoutMs?: number;
  readonly retryDelayMs?: number;
}

/** `idempotencyKey` : la même pour toutes les reprises d'un même message. */
export type SendEmail = (mail: OutgoingEmail, idempotencyKey: string) => Promise<void>;

/** Seul le nom est gardé par la file et les journaux. */
function failure(reason: string): Error {
  const error = new Error('e-mail non remis au fournisseur');
  error.name = `EmailSendFailed_${reason}`;
  return error;
}

export function resendSender(options: ResendOptions): SendEmail {
  const {
    apiKey,
    from,
    baseUrl = 'https://api.resend.com',
    attempts = 3,
    timeoutMs = 10_000,
    retryDelayMs = 500,
  } = options;

  return async ({ to, subject, text }, idempotencyKey) => {
    const body = JSON.stringify({ from, to: [to], subject, text });
    for (let attempt = 1; ; attempt += 1) {
      let reason: string;
      let retry = true;
      try {
        const response = await fetch(`${baseUrl}/emails`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            'idempotency-key': idempotencyKey,
            // Sans lui, Resend peut répondre 403.
            'user-agent': 'fanours-mail',
          },
          body,
          // Une redirection emporterait le message ailleurs.
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        // La réponse n'est pas lue : elle peut citer le destinataire.
        await response.body?.cancel();
        if (response.ok) return;
        reason = String(response.status);
        // 409 : le premier envoi de cette clé est encore en cours.
        retry = [409, 429].includes(response.status) || response.status >= 500;
      } catch {
        reason = 'network';
      }
      if (!retry || attempt >= attempts) throw failure(reason);
      await sleep(retryDelayMs * 2 ** (attempt - 1));
    }
  };
}
