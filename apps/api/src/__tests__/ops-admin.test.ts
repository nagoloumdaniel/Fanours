// Finance, journal, clients et vues logistiques du back-office.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { registerVerified, startHarness, userIdOf, type Client, type Harness } from './support.js';

let h: Harness;
let boss: Client;
let finance: Client;
let support: Client;
let analyst: Client;
let compliance: Client;
let buyer: Client;
let buyerId: string;

const today = new Date().toISOString().slice(0, 10);

/** Une commande et son paiement encaissé ; le message du prestataire est facultatif. */
async function paid(reference: string, amount: string, providerMinor: number | null) {
  const order = await h.owner.query<{ id: string }>(
    `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
       incoterm, sales_mode, destination_country, snapshot, paid_at)
     VALUES ($1, $2, 'paid', 'EUR', $3, $4, 'DAP', 'wholesale', 'FR', '{}', now()) RETURNING id`,
    [`FO-${reference}`, buyerId, amount, randomUUID()],
  );
  await h.owner.query(
    `INSERT INTO payment (order_id, provider, provider_payment_id, method, currency, amount,
       status, idempotency_key, paid_at)
     VALUES ($1, 'sandbox', $2, 'card', 'EUR', $3, 'succeeded', $4, now())`,
    [order.rows[0]!.id, reference, amount, randomUUID()],
  );
  if (providerMinor === null) return;
  await h.owner.query(
    `INSERT INTO payment_event (provider, provider_event_id, type, raw_payload, signature_valid)
     VALUES ('sandbox', $1, 'payment.succeeded', $2, true)`,
    [randomUUID(), { data: { reference, amountMinor: providerMinor, currency: 'EUR' } }],
  );
}

beforeAll(async () => {
  h = await startHarness();
  boss = await staff(h, 'boss@example.test', 'super_admin');
  finance = await staff(h, 'fin@example.test', 'finance_manager');
  support = await staff(h, 'sup@example.test', 'support_agent');
  analyst = await staff(h, 'ana@example.test', 'analyst_readonly');
  compliance = await staff(h, 'cmp@example.test', 'compliance_manager');
  buyer = await registerVerified(h, 'buyer@example.test');
  buyerId = await userIdOf(h, 'buyer@example.test');
  await paid('match', '10', 1000);
  await paid('short', '10', 900);
  await paid('silent', '5', null);
});
afterAll(async () => {
  await h.stop();
});

interface Lines {
  lines: {
    id: string;
    reference: string;
    status: string;
    differenceMinor: number;
    state: string;
    history: { id: number; action: string; note: string }[];
  }[];
  counts: Record<string, number>;
}

describe('rapprochement', () => {
  it('signale les écarts, se rejoue sans doublon et garde la trace du traitement', async () => {
    const run = () => finance.post('/v1/admin/finance/reconciliations', { day: today });
    const first = dataOf<{ runId: string; differences: number }>(await run());
    expect(first.differences).toBe(2);
    const read = async () =>
      dataOf<Lines>(await finance.get('/v1/admin/finance/reconciliations/lines'));
    const { lines } = await read();
    expect(lines.map((l) => [l.reference, l.status, l.differenceMinor]).sort()).toEqual([
      ['short', 'variance', -100],
      ['silent', 'missing_provider', -500],
    ]);
    const id = lines.find((l) => l.reference === 'short')!.id;
    const path = `/v1/admin/finance/reconciliations/lines/${id}`;
    const note = { action: 'accept', note: 'Frais retenus par le prestataire' };
    expect((await support.call('PATCH', path, note)).status).toBe(403);
    expect((await finance.call('PATCH', path, note)).status).toBe(200);
    // Proposé, pas acquis : il faut une seconde personne.
    const state = async () => (await read()).lines.find((l) => l.id === id)!.state;
    expect(await state()).toBe('pending_review');
    const noteId = (await read()).lines.find((l) => l.id === id)!.history.at(-1)!.id;
    expect((await finance.post(`${path}/approve`, { noteId })).status).toBe(403);
    // Une proposition remplacée depuis la lecture : l'ancienne ne s'approuve plus.
    expect((await finance.call('PATCH', path, note)).status).toBe(200);
    expect((await boss.post(`${path}/approve`, { noteId })).status).toBe(409);
    const latest = (await read()).lines.find((l) => l.id === id)!.history.at(-1)!.id;
    expect((await boss.post(`${path}/approve`, { noteId: latest })).status).toBe(200);
    expect(await state()).toBe('accepted');
    expect((await boss.post(`${path}/approve`, { noteId: latest })).status).toBe(409);
    expect(dataOf<{ runId: string }>(await run()).runId).toBe(first.runId);
    const again = await read();
    expect(again.lines).toHaveLength(2);
    expect(again.counts).toEqual({ accepted: 1, open: 1 });
  });

  it('garde chaque note et exige un second facteur récent', async () => {
    const found = dataOf<Lines>(await finance.get('/v1/admin/finance/reconciliations/lines'));
    const short = found.lines.find((l) => l.reference === 'short')!;
    expect(short.history.map((entry) => entry.action)).toEqual(['accept', 'accept', 'approve']);
    const path = `/v1/admin/finance/reconciliations/lines/${short.id}`;
    const again = { action: 'investigate', note: 'Le prestataire doit confirmer' };
    await h.owner.query(`UPDATE session SET mfa_verified_at = now() - interval '1 hour'
      WHERE user_id = (SELECT id FROM "user" WHERE email_normalized = 'fin@example.test')`);
    expect((await finance.call('PATCH', path, again)).status).toBe(403);
    await h.owner.query(`UPDATE session SET mfa_verified_at = now()`);
    expect((await finance.call('PATCH', path, again)).status).toBe(200);
    const after = dataOf<Lines>(await finance.get('/v1/admin/finance/reconciliations/lines'));
    expect(after.lines.find((l) => l.id === short.id)!.history.map((e) => e.note)).toEqual([
      'Frais retenus par le prestataire',
      'Frais retenus par le prestataire',
      'Frais retenus par le prestataire',
      'Le prestataire doit confirmer',
    ]);
    await expect(
      h.appPool.query(`UPDATE payment_reconciliation_note SET note = 'efface'`),
    ).rejects.toThrow();
  });

  it('donne chaque montant avec sa base', async () => {
    const reply = await finance.get(`/v1/admin/finance/summary?from=${today}&to=${today}`);
    expect(dataOf<{ figures: unknown[] }>(reply).figures).toEqual([
      { basis: 'cash_received', currency: 'EUR', amountMinor: 2500, count: 3 },
      { basis: 'gross_revenue', currency: 'EUR', amountMinor: 2500, count: 3 },
      { basis: 'orders_created', currency: null, amountMinor: null, count: 3 },
    ]);
  });

  it('n’exporte qu’après une seconde personne, une seule fois', async () => {
    const path = '/v1/admin/finance/exports';
    const period = { from: today, to: today };
    expect((await analyst.post(path, period)).status).toBe(403);
    const { id } = dataOf<{ id: string }>(await finance.post(path, period));
    expect((await finance.post(`${path}/${id}/execute`)).status).toBe(409);
    expect((await finance.post(`${path}/${id}/approve`)).status).toBe(403);
    expect((await boss.post(`${path}/${id}/approve`)).status).toBe(201);
    expect((await boss.post(`${path}/${id}/execute`)).status).toBe(403);
    const file = await finance.post(`${path}/${id}/execute`);
    expect(dataOf<{ csv: string }>(file).csv).toContain('FO-match,payment,EUR,10.0000');
    expect((await finance.post(`${path}/${id}/execute`)).status).toBe(409);
  });
});

interface Entries {
  entries: { id: number; action: string; metadata: Record<string, unknown> }[];
}

describe('journal', () => {
  it('filtre, masque les valeurs inconnues et réserve l’export', async () => {
    const found = dataOf<Entries>(
      await boss.get('/v1/admin/audit-log?action=finance.reconciliation.'),
    );
    expect(found.entries.length).toBeGreaterThan(1);
    expect(found.entries.every((e) => e.action.startsWith('finance.reconciliation.'))).toBe(true);
    expect((await support.get('/v1/admin/audit-log')).status).toBe(403);
    const read = await analyst.get('/v1/admin/audit-log?action=coupon.');
    expect(read.status).toBe(200);
    const run = dataOf<Entries>(
      await boss.get('/v1/admin/audit-log?action=finance.reconciliation.run'),
    );
    expect(run.entries[0]?.metadata).toMatchObject({ day: today });
    expect(JSON.stringify((await analyst.get('/v1/admin/audit-log')).body)).not.toContain(
      'metadata',
    );
    expect((await analyst.post('/v1/admin/audit-log/export', {})).status).toBe(403);
    const file = await finance.post('/v1/admin/audit-log/export', { action: 'finance.' });
    expect(dataOf<{ csv: string }>(file).csv).toContain('finance.export.executed');
    const logged = await h.owner.query(`SELECT 1 FROM audit_log WHERE action = 'audit.export'`);
    expect(logged.rowCount).toBe(1);
  });

  it('confirme la chaîne, puis désigne l’entrée altérée', async () => {
    const verify = async () =>
      dataOf<{ checked: number; brokenAtId: number | null }>(
        await boss.get('/v1/admin/audit-log/verify'),
      );
    expect((await verify()).brokenAtId).toBeNull();
    // Seul le propriétaire de la base peut retirer le verrou : base jetable de test.
    const target = await h.owner.query<{ id: string }>(
      `SELECT id FROM audit_log ORDER BY id LIMIT 1`,
    );
    await h.owner.query('ALTER TABLE audit_log DISABLE TRIGGER trg_audit_immutable');
    await h.owner.query(`UPDATE audit_log SET action = 'altered' WHERE id = $1`, [
      target.rows[0]!.id,
    ]);
    await h.owner.query('ALTER TABLE audit_log ENABLE TRIGGER trg_audit_immutable');
    expect((await verify()).brokenAtId).toBe(Number(target.rows[0]!.id));
  });
});

describe('clients', () => {
  it('sans droit de contact, l’adresse ne se devine pas lettre par lettre', async () => {
    const search = async (q: string) =>
      dataOf<{ customers: { email: string }[] }>(
        await compliance.get(`/v1/admin/customers?q=${encodeURIComponent(q)}`),
      ).customers;
    expect(await search('b')).toEqual([]);
    expect(await search('buyer@')).toEqual([]);
    expect(await search('buyer@example.test')).toMatchObject([{ email: 'b***@example.test' }]);
    expect(await search(buyerId)).toHaveLength(1);
  });

  it('cherche, masque l’adresse hors support et ferme les sessions', async () => {
    const list = async (client: Client) =>
      dataOf<{ customers: { email: string }[] }>(await client.get('/v1/admin/customers?q=buyer@'))
        .customers;
    expect(await list(support)).toMatchObject([{ email: 'buyer@example.test' }]);
    expect((await finance.get('/v1/admin/customers')).status).toBe(403);
    const sheet = dataOf<{ orders: unknown[]; payments: unknown[]; documents: null }>(
      await support.get(`/v1/admin/customers/${buyerId}`),
    );
    expect(sheet.orders).toHaveLength(3);
    expect(sheet.payments).toHaveLength(3);
    const reset = `/v1/admin/customers/${buyerId}/security-reset`;
    expect((await support.post(reset)).status).toBe(403);
    expect((await boss.post(reset)).status).toBe(200);
    expect((await buyer.get('/v1/auth/session')).status).toBe(401);
    const staffId = await userIdOf(h, 'fin@example.test');
    expect((await boss.get(`/v1/admin/customers/${staffId}`)).status).toBe(404);
  });
});

describe('contrôle de chaîne', () => {
  it('limite une lecture complète coûteuse', async () => {
    const statuses = [];
    for (let n = 0; n < 6; n += 1) {
      statuses.push((await boss.get('/v1/admin/audit-log/verify')).status);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('second facteur ancien', () => {
  it('ne montre ni justificatifs ni détail du journal, et n’approuve pas un document', async () => {
    await h.owner.query(
      `INSERT INTO business_account (user_id, legal_name, country, address, phone, contact_role)
       VALUES ($1, 'Essai SARL', 'FR', '1 rue de l’Essai', '+33600000000', 'gérant')`,
      [buyerId],
    );
    const sheet = async () =>
      dataOf<{ documents: unknown[] | null; documentsLocked: boolean }>(
        await compliance.get(`/v1/admin/customers/${buyerId}`),
      );
    const entries = async () =>
      JSON.stringify((await boss.get('/v1/admin/audit-log?action=finance.')).body);
    expect(await sheet()).toMatchObject({ documents: [], documentsLocked: false });
    expect(await entries()).toContain('metadata');
    await h.owner.query(`UPDATE session SET mfa_verified_at = now() - interval '11 minutes'`);
    expect(await sheet()).toMatchObject({ documents: null, documentsLocked: true });
    expect(await entries()).not.toContain('metadata');
    const approve = await compliance.post(`/v1/admin/product-changes/${randomUUID()}/approve`);
    expect(approve.status).toBe(403);
    expect(approve.body.error.code).toBe('mfa_required');
    await h.owner.query(`UPDATE session SET mfa_verified_at = now()`);
  });
});

describe('vues logistiques', () => {
  it('liste les commandes à expédier et les règles à revoir', async () => {
    const waiting = dataOf<{ number: string }[]>(await boss.get('/v1/admin/logistics/to-ship'));
    expect(waiting.map((row) => row.number)).toContain('FO-match');
    expect((await boss.get('/v1/admin/logistics/exceptions')).status).toBe(200);
    expect((await boss.get('/v1/admin/compliance/review-due')).status).toBe(200);
  });
});
