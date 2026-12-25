import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { Client, registerVerified, startHarness, userIdOf, type Harness } from './support.js';

let h: Harness;
let requester: Client;
let approver: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

const grid = (first: number, extra: Record<string, unknown> = {}) => ({
  action: 'replace_tiers',
  productId: item.id,
  variantId: null,
  channel: 'wholesale',
  currency: 'EUR',
  tiers: [
    { minQty: 6, maxQty: 47, unitAmountMinor: first },
    { minQty: 48, maxQty: null, unitAmountMinor: first - 200 },
  ],
  ...extra,
});

async function change(body: unknown): Promise<string> {
  const requested = await requester.post('/v1/admin/price-changes', body);
  expect(requested.status).toBe(201);
  const id = idOf(requested);
  expect((await approver.post(`/v1/admin/price-changes/${id}/approve`)).status).toBe(201);
  expect((await requester.post(`/v1/admin/price-changes/${id}/execute`)).status).toBe(201);
  return id;
}

const price = async (quantity: number) =>
  dataOf<{
    allowed: boolean;
    reason: string | null;
    unitAmountMinor: number;
    totalAmountMinor: number;
  }>(
    await new Client(h).get(
      `/v1/products/${item.slug}/price?variantId=${item.variantId}&quantity=${quantity}`,
    ),
  );

beforeAll(async () => {
  h = await startHarness();
  requester = await staff(h, 'prix-a@example.test', 'catalog_manager');
  approver = await staff(h, 'prix-b@example.test', 'catalog_manager');
  item = await draftProduct(requester, 'CUP-1');
});
afterAll(async () => {
  await h.stop();
});

describe('changements de prix à double contrôle', () => {
  it('refuse l’auto-approbation et l’exécution sans approbation', async () => {
    const requested = await requester.post('/v1/admin/price-changes', grid(1200));
    const id = idOf(requested);
    expect((await requester.post(`/v1/admin/price-changes/${id}/execute`)).status).toBe(409);
    expect((await requester.post(`/v1/admin/price-changes/${id}/approve`)).status).toBe(403);
    expect((await approver.post(`/v1/admin/price-changes/${id}/approve`)).status).toBe(201);
    expect((await requester.post(`/v1/admin/price-changes/${id}/execute`)).status).toBe(201);
    expect((await requester.post(`/v1/admin/price-changes/${id}/execute`)).status).toBe(409);
  });

  it('calcule le prix côté serveur et ignore un prix fourni par le navigateur', async () => {
    await requester.post(`/v1/admin/products/${item.id}/status`, { status: 'published' });
    expect(await price(6)).toMatchObject({ unitAmountMinor: 1200, totalAmountMinor: 7200 });
    expect(await price(48)).toMatchObject({ unitAmountMinor: 1000, totalAmountMinor: 48_000 });
    expect(await price(3)).toMatchObject({ allowed: false, reason: 'below_moq' });
    expect(await price(7)).toMatchObject({ reason: 'not_a_multiple' });
    const forged = await new Client(h).get(
      `/v1/products/${item.slug}/price?variantId=${item.variantId}&quantity=6&unitAmountMinor=1`,
    );
    expect(forged.status).toBe(400);
  });

  it('remplace la grille en gardant l’historique et la trace', async () => {
    const id = await change(grid(1500));
    expect(await price(6)).toMatchObject({ unitAmountMinor: 1500 });
    const history = await h.owner.query(
      'SELECT count(*)::int AS n, count(valid_to)::int AS closed FROM price_tier',
    );
    expect(history.rows[0]).toEqual({ n: 4, closed: 2 });
    const audit = await h.owner.query(
      `SELECT metadata FROM audit_log WHERE action = 'price.changed' ORDER BY id DESC LIMIT 1`,
    );
    expect(JSON.stringify(audit.rows[0])).toContain('"unitPrice":"12.0000"');
    const events = await h.owner.query(`SELECT 1 FROM outbox_event WHERE idempotency_key = $1`, [
      `price:${id}`,
    ]);
    expect(events.rowCount).toBe(1);
  });

  it('refuse une grille qui ne couvre plus le minimum d’un produit publié', async () => {
    const body = grid(900, { tiers: [{ minQty: 24, maxQty: null, unitAmountMinor: 900 }] });
    const id = idOf(await requester.post('/v1/admin/price-changes', body));
    await approver.post(`/v1/admin/price-changes/${id}/approve`);
    expect((await requester.post(`/v1/admin/price-changes/${id}/execute`)).status).toBe(409);
    expect(await price(6)).toMatchObject({ unitAmountMinor: 1500 });
  });

  it.each([
    ['XAF', '1500.0000'],
    ['XOF', '1500.0000'],
    ['JPY', '1500.0000'],
    ['CNY', '15.0000'],
  ])('sert un prix en %s avec ses décimales', async (currency, price) => {
    await change(
      grid(0, { currency, tiers: [{ minQty: 6, maxQty: null, unitAmountMinor: 1500 }] }),
    );
    const stored = await h.owner.query(
      'SELECT unit_price::text AS price FROM price_tier WHERE currency = $1',
      [currency],
    );
    expect(stored.rows).toEqual([{ price }]);
    const quoted = await new Client(h).get(
      `/v1/products/${item.slug}/price?variantId=${item.variantId}&quantity=6&currency=${currency}`,
    );
    expect(dataOf(quoted)).toMatchObject({ unitAmountMinor: 1500, totalAmountMinor: 9000 });
    const found = await new Client(h).get(`/v1/search?currency=${currency}`);
    expect(dataOf<{ items: unknown[] }>(found).items).toMatchObject([
      { unitAmountMinor: 1500, currency },
    ]);
  });

  it('ne publie pas la grille d’une variante désactivée', async () => {
    const created = await requester.post(`/v1/admin/products/${item.id}/variants`, {
      sku: 'CUP-1-OFF',
    });
    const variantId = idOf(created);
    await change(grid(800, { variantId }));
    const listed = async () =>
      dataOf<{ tiers: { variantId: string | null }[] }>(
        await new Client(h).get(`/v1/products/${item.slug}/tiers`),
      ).tiers.filter((tier) => tier.variantId === variantId);
    expect(await listed()).toHaveLength(2);
    await requester.call('PATCH', `/v1/admin/products/${item.id}/variants/${variantId}`, {
      isActive: false,
    });
    expect(await listed()).toHaveLength(0);
  });

  it('refuse une devise fermée, et l’ouvre par une donnée', async () => {
    const url = `/v1/products/${item.slug}/tiers?currency=GBP`;
    expect((await new Client(h).get(url)).status).toBe(400);
    await h.owner.query(`UPDATE currency SET is_enabled = true WHERE code = 'GBP'`);
    expect((await new Client(h).get(url)).status).toBe(200);
  });

  it('applique un prix négocié au seul client concerné, puis le retire', async () => {
    await registerVerified(h, 'acheteur@example.test');
    const customerId = await userIdOf(h, 'acheteur@example.test');
    await change({
      action: 'customer_rule',
      customerId,
      productId: item.id,
      variantId: null,
      currency: 'EUR',
      minQty: 6,
      unitAmountMinor: null,
      discountBps: 1000,
      priority: 1,
      validTo: null,
    });
    expect(await price(6)).toMatchObject({ unitAmountMinor: 1500 });
    const rule = await h.owner.query<{ id: string }>('SELECT id FROM customer_price_rule');
    await change({ action: 'end_customer_rule', ruleId: rule.rows[0]!.id });
    const open = await h.owner.query('SELECT 1 FROM customer_price_rule WHERE valid_to IS NULL');
    expect(open.rowCount).toBe(0);
  });

  it('refuse à un bénéficiaire de demander ou d’approuver son propre prix', async () => {
    for (const email of ['prix-a@example.test', 'prix-b@example.test']) {
      const requested = await requester.post('/v1/admin/price-changes', {
        action: 'customer_rule',
        customerId: await userIdOf(h, email),
        productId: item.id,
        variantId: null,
        currency: 'EUR',
        minQty: 6,
        unitAmountMinor: 1,
        discountBps: null,
        priority: 1,
        validTo: null,
      });
      const id = idOf(requested);
      await approver.post(`/v1/admin/price-changes/${id}/approve`);
      const executed = await requester.post(`/v1/admin/price-changes/${id}/execute`);
      expect(executed.status, email).toBe(403);
    }
    const rules = await h.owner.query('SELECT 1 FROM customer_price_rule WHERE unit_price < 1');
    expect(rules.rowCount).toBe(0);
  });

  it('refuse d’exécuter une demande établie sur une grille remplacée depuis', async () => {
    const stale = idOf(await requester.post('/v1/admin/price-changes', grid(1100)));
    await approver.post(`/v1/admin/price-changes/${stale}/approve`);
    await change(grid(1900));
    expect((await requester.post(`/v1/admin/price-changes/${stale}/execute`)).status).toBe(409);
    expect(await price(6)).toMatchObject({ unitAmountMinor: 1900 });
  });
});
