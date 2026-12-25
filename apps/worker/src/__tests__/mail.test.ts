import type { EmailJob } from '@fanours/db';
import { describe, expect, it } from 'vitest';
import { composeOrderMail, mailerFor } from '../mail.js';

const job = (locale: string) =>
  ({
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

  it('échoue hors local et test : rien n’est dit envoyé sans fournisseur', async () => {
    const mail = composeOrderMail(job('en'), 'https://shop.fanours.test');
    for (const env of ['staging', 'production', 'local']) {
      await expect(mailerFor(env, env === 'local' ? undefined : '/tmp/x')(mail)).rejects.toThrow();
    }
  });
});
