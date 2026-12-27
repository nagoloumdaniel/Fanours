import { expect, it } from 'vitest';
import { Client, PASSWORD, startHarness } from './support.js';

it('journalise le statut d’un envoi refusé, sans adresse ni message', async () => {
  const refused = new Error('refus pour muet@example.test');
  refused.name = 'EmailSendFailed_422';
  const h = await startHarness({}, { send: () => Promise.reject(refused) });
  try {
    await new Client(h).post('/v1/auth/signup', {
      email: 'muet@example.test',
      password: PASSWORD,
    });
    await expect.poll(() => h.logs.join('')).toContain('EmailSendFailed_422');
    expect(h.logs.join('')).toContain('mail.failed');
    expect(h.logs.join('')).not.toContain('muet@example.test');
  } finally {
    await h.stop();
  }
});
