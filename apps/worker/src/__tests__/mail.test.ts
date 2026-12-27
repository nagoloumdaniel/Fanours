import type { EmailJob } from '@fanours/db';
import { describe, expect, it, vi } from 'vitest';
import { composeOrderMail, logged, mailerFor } from '../mail.js';

const keys = { EMAIL_API_KEY: 're_test', EMAIL_FROM: 'no-reply@fanours.test' };

const job = (locale: string) =>
  ({
    id: 'job-1',
    templateKey: 'payment_succeeded',
    toEmail: 'a@example.test',
    locale,
    payload: { orderId: 'o1', orderNumber: 'FO-1', amountMinor: 1500, currency: 'XAF' },
  }) as unknown as EmailJob;

describe('e-mails de commande', () => {
  it('rédige dans la langue de la commande, sans décimale pour le franc CFA', () => {
    for (const [locale, route] of [
      ['fr-FR', 'fr'],
      ['en', 'en'],
      ['zh-CN', 'zh-cn'],
    ]) {
      const mail = composeOrderMail(job(locale!), 'https://shop.fanours.test');
      expect(mail.subject).toContain('FO-1');
      expect(mail.text).toContain(`https://shop.fanours.test/${route}/commandes/o1`);
      expect(mail.text).not.toMatch(/1\D?500[.,]00/);
    }
  });

  it('sans dossier local, rien n’est dit envoyé', async () => {
    const mail = composeOrderMail(job('en'), 'https://shop.fanours.test');
    for (const APP_ENV of ['local', 'test'] as const) {
      await expect(mailerFor({ ...keys, APP_ENV }, undefined)(mail)).rejects.toThrow();
    }
  });

  it.each(['staging', 'production'] as const)(
    'en %s, passe par Resend, sans écrire de fichier ni reprendre en ligne',
    async (APP_ENV) => {
      const fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 500 }));
      vi.stubGlobal('fetch', fetch);
      const mail = composeOrderMail(job('en'), 'https://shop.fanours.test');
      const send = mailerFor({ ...keys, APP_ENV }, '/tmp/jamais');
      await expect(send(mail)).rejects.toMatchObject({ name: 'EmailSendFailed_500' });
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.resend.com/emails');
      expect(new Headers(init.headers).get('idempotency-key')).toBe('delivery/job-1');
      vi.unstubAllGlobals();
    },
  );
});

describe('échec d’envoi', () => {
  it('est journalisé avec le statut seul, puis rendu à la file', async () => {
    const failure = new Error('refus pour a@example.test');
    failure.name = 'EmailSendFailed_422';
    const error = vi.fn();
    const mail = composeOrderMail(job('en'), 'https://shop.fanours.test');
    await expect(logged(() => Promise.reject(failure), { error })(mail)).rejects.toBe(failure);
    expect(error.mock.calls[0]![0]).toEqual({
      event: 'mail.failed',
      kind: 'payment_succeeded',
      error: 'EmailSendFailed_422',
    });
  });
});
