// Vue globale : chiffres lus des commandes, droits et indisponibilités déclarées.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { Client, registerVerified, startHarness, userIdOf, type Harness } from './support.js';

let h: Harness;
let analyst: Client;
let catalog: Client;

interface Value {
  key: string;
  currency: string | null;
  value: number | null;
  reason: string | null;
}
interface Overview {
  values: Value[];
  options: { countries: string[]; currencies: string[] };
}
const today = new Date().toISOString().slice(0, 10);
const overview = async (query = '') =>
  dataOf<Overview>(
    await analyst.get(`/v1/admin/analytics/overview?from=${today}&to=${today}${query}`),
  );
const of = (data: Overview, key: string) =>
  data.values.filter((v) => v.key === key).map((v) => [v.currency, v.value, v.reason]);

beforeAll(async () => {
  h = await startHarness();
  analyst = await staff(h, 'analyst@example.test', 'analyst_readonly');
  catalog = await staff(h, 'catalog@example.test', 'catalog_manager');
  await registerVerified(h, 'buyer@example.test');
  const buyer = await userIdOf(h, 'buyer@example.test');
  for (const [number, currency, total, status] of [
    ['FO-A1', 'EUR', '10', 'paid'],
    ['FO-A2', 'EUR', '30', 'paid'],
    ['FO-A3', 'XAF', '5000', 'paid'],
    ['FO-A4', 'EUR', '99', 'cancelled'],
  ]) {
    const order = await h.owner.query<{ id: string }>(
      `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
         incoterm, sales_mode, destination_country, snapshot, paid_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'DAP', 'wholesale', 'FR', '{}', now()) RETURNING id`,
      [number, buyer, status, currency, total, randomUUID()],
    );
    await h.owner.query(
      `INSERT INTO payment (order_id, provider, provider_payment_id, method, currency, amount,
         status, idempotency_key, paid_at)
       VALUES ($1, 'sandbox', $2, 'card', $3, $4, 'succeeded', $5, now())`,
      [order.rows[0]!.id, number, currency, total, randomUUID()],
    );
  }
});
afterAll(async () => {
  await h.stop();
});

describe('vue globale', () => {
  it('garde chaque devise à part et ne compte pas les commandes annulées', async () => {
    const data = await overview();
    expect(of(data, 'gross_revenue')).toEqual([
      ['EUR', 4000, null],
      ['XAF', 5000, null],
    ]);
    expect(of(data, 'average_order_value')).toEqual([
      ['EUR', 2000, null],
      ['XAF', 5000, null],
    ]);
    expect(of(data, 'orders_created')).toEqual([[null, 4, null]]);
    expect(data.options).toMatchObject({ countries: ['FR'], currencies: ['EUR', 'XAF'] });
    expect(of(await overview('&currency=XAF'), 'gross_revenue')).toEqual([['XAF', 5000, null]]);
    expect(of(await overview('&country=CM'), 'orders_created')).toEqual([[null, 0, null]]);
  });

  it('dit pourquoi un chiffre manque au lieu d’afficher zéro', async () => {
    const data = await overview();
    expect(of(data, 'gross_margin')).toEqual([[null, null, 'cost_data']]);
    expect(of(data, 'conversion_rate')).toEqual([[null, null, 'analytics_provider']]);
    expect(of(data, 'delivery_days')).toEqual([[null, null, 'no_data']]);
    const filtered = await overview(`&category=${randomUUID()}`);
    expect(of(filtered, 'cash_received')).toEqual([[null, null, 'not_by_category']]);
  });

  it('trace une valeur par jour dans une seule devise', async () => {
    const reply = await analyst.get(`/v1/admin/analytics/series?from=${today}&to=${today}`);
    expect(dataOf(reply)).toEqual({
      currency: 'EUR',
      days: [today],
      grossRevenue: [4000],
      cashReceived: [13_900],
      ordersCreated: [4],
    });
  });

  it('donne au marketing les nombres et les taux, sans aucun montant', async () => {
    const marketing = await staff(h, 'mkt-kpi@example.test', 'marketing_manager');
    for (const extra of ['', '&currency=EUR', `&category=${randomUUID()}`]) {
      const data = dataOf<Overview>(
        await marketing.get(`/v1/admin/analytics/overview?from=${today}&to=${today}${extra}`),
      );
      const amounts = [
        'gross_revenue',
        'refunded_amount',
        'net_revenue',
        'cash_received',
        'average_order_value',
      ];
      expect(data.values.filter((v) => amounts.includes(v.key))).toEqual([]);
      expect(of(data, 'orders_created')).toHaveLength(1);
    }
    const reply = await marketing.get(`/v1/admin/analytics/series?from=${today}&to=${today}`);
    expect(dataOf(reply)).toMatchObject({
      grossRevenue: null,
      cashReceived: null,
      ordersCreated: [4],
    });
  });

  it('refuse un rôle sans le droit et une période de plus d’un an', async () => {
    const path = `/v1/admin/analytics/overview?from=${today}&to=${today}`;
    expect((await catalog.get(path)).status).toBe(403);
    expect((await new Client(h).get(path)).status).toBe(401);
    const long = `/v1/admin/analytics/overview?from=2020-01-01&to=${today}`;
    expect((await analyst.get(long)).status).toBe(400);
  });

  it('limite chaque personne', async () => {
    const path = `/v1/admin/analytics/overview?from=${today}&to=${today}`;
    const statuses: number[] = [];
    for (let i = 0; i < 31; i += 1) statuses.push((await analyst.get(path)).status);
    expect(statuses.at(-1)).toBe(429);
  });
});
