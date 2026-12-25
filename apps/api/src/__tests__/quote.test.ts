import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf } from './catalog-support.js';
import { offer, quoteWorld, requested, sendOffer } from './quote-support.js';
import { startHarness, type Harness } from './support.js';

let h: Harness;
let world: Awaited<ReturnType<typeof quoteWorld>>;

interface Detail {
  status: string;
  revisions: {
    revisionNo: number;
    sent: boolean;
    subtotalMinor: number;
    totalMinor: number;
    dueOnDeliveryMinor: number | null;
    reason: string;
  }[];
  messages: { body: string; fromTeam: boolean; internal: boolean }[];
}

beforeAll(async () => {
  h = await startHarness();
  world = await quoteWorld(h);
});
afterAll(async () => {
  await h.stop();
});

describe('devis à révisions', () => {
  it('ne montre à l’acheteur que les offres envoyées par une seconde personne', async () => {
    const { author, sender, variantId } = world;
    const { client, id } = await requested(h, 'offre', variantId);
    const mine = async () => dataOf<Detail>(await client.get(`/v1/quote-requests/${id}`));
    expect(await mine()).toMatchObject({ status: 'submitted', revisions: [] });

    const draft = await author.post(`/v1/admin/quote-requests/${id}/revisions`, offer(variantId));
    expect(draft.status).toBe(201);
    expect((await mine()).revisions).toEqual([]);
    const send = `/v1/admin/quote-requests/${id}/revisions/1/send`;
    expect((await author.post(send)).status).toBe(403);
    expect((await client.post(send)).status).toBe(403);
    await expect(
      h.appPool.query(`UPDATE quote_revision SET sent_by = created_by, sent_at = now()`),
    ).rejects.toThrow();
    await expect(h.appPool.query(`UPDATE quote_revision SET content = '{}'`)).rejects.toThrow();

    expect((await sender.post(send)).status).toBe(200);
    expect((await sender.post(send)).status).toBe(409);
    const seen = await mine();
    expect(seen.status).toBe('sent');
    expect(seen.revisions).toMatchObject([
      { revisionNo: 1, subtotalMinor: 9600, totalMinor: 14_600, reason: 'Première offre' },
    ]);

    await sendOffer(author, sender, id, offer(variantId, { shippingMinor: 4000, reason: 'Port' }));
    expect((await mine()).revisions.map((r) => r.revisionNo)).toEqual([2, 1]);
  });

  it('garde les échanges internes hors de la vue de l’acheteur', async () => {
    const { author, sender, variantId } = world;
    const { client, id } = await requested(h, 'echange', variantId);
    await sendOffer(author, sender, id, offer(variantId));
    const staffPath = `/v1/admin/quote-requests/${id}/messages`;
    await author.post(staffPath, { body: 'Marge faible', internal: true });
    await author.post(staffPath, { body: 'Bonjour', internal: false });
    const posted = await client.post(`/v1/quote-requests/${id}/messages`, {
      body: 'Peut-on baisser le port ?',
    });
    expect(posted.status).toBe(201);
    const seen = dataOf<Detail>(await client.get(`/v1/quote-requests/${id}`));
    expect(seen.status).toBe('negotiating');
    expect(seen.messages.map((m) => [m.body, m.fromTeam])).toEqual([
      ['Bonjour', true],
      ['Peut-on baisser le port ?', false],
    ]);
    const all = dataOf<Detail>(await sender.get(`/v1/admin/quote-requests/${id}`));
    expect(all.messages.map((m) => m.body)).toContain('Marge faible');
    const mails = await h.owner.query<{ template_key: string }>(
      'SELECT template_key FROM email_delivery',
    );
    expect(mails.rows.map((row) => row.template_key)).toEqual(
      expect.arrayContaining(['quote_sent', 'quote_reply']),
    );
  });

  it('cache le devis d’un autre, refuse les offres invalides et expire', async () => {
    const { author, sender, variantId } = world;
    const first = await requested(h, 'proprietaire', variantId);
    const other = await requested(h, 'curieux', variantId);
    expect((await other.client.get(`/v1/quote-requests/${first.id}`)).status).toBe(404);
    expect((await other.client.post(`/v1/quote-requests/${first.id}/reject`)).status).toBe(404);

    const path = `/v1/admin/quote-requests/${first.id}/revisions`;
    const bad = (extra: Record<string, unknown>) => author.post(path, offer(variantId, extra));
    // Sous le minimum de commande, validité passée, DDP sans règle confirmée.
    expect((await bad({ lines: [{ variantId, quantity: 5, unitAmountMinor: 200 }] })).status).toBe(
      400,
    );
    expect((await bad({ validUntil: '2020-01-01T00:00:00.000Z' })).status).toBe(400);
    expect((await bad({ incoterm: 'DDP' })).status).toBe(400);

    await sendOffer(author, sender, first.id, offer(variantId));
    await h.owner.query(
      `ALTER TABLE quote_revision DISABLE TRIGGER USER;
       UPDATE quote_revision SET created_at = now() - interval '2 days',
         valid_until = now() - interval '1 day' WHERE quote_id = '${first.id}';
       ALTER TABLE quote_revision ENABLE TRIGGER USER`,
    );
    const seen = dataOf<Detail>(await first.client.get(`/v1/quote-requests/${first.id}`));
    expect(seen.status).toBe('expired');
    expect((await first.client.post(`/v1/quote-requests/${first.id}/reject`)).status).toBe(409);

    await sendOffer(author, sender, first.id, offer(variantId, { reason: 'Réémission' }));
    expect((await first.client.post(`/v1/quote-requests/${first.id}/reject`)).status).toBe(200);
    expect((await author.post(path, offer(variantId))).status).toBe(409);
  });
});
