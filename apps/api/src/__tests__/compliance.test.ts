import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { Client, startHarness, type Harness } from './support.js';

let h: Harness;
let officer: Client;
let second: Client;
let manager: Client;
let second2: Client;
let admin: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

// Taux d'essai irréels : aucun ne décrit un pays.
const version = (rateBps: number, over: Record<string, unknown> = {}) => ({
  validFrom: '2020-01-01T00:00:00.000Z',
  calculationMode: 'percentage',
  rateBps,
  certainty: 'validated',
  sourceUrl: 'https://example.invalid/essai',
  sourceAuthority: 'Essai',
  sourceTitle: 'Règle fictive',
  sourceConsultedAt: '2026-01-01',
  ...over,
});
const newRule = (key: string, ruleType: string, rateBps: number) => ({
  action: 'create_rule',
  key,
  countryCode: 'FR',
  ruleType,
  scope: 'global',
  version: version(rateBps),
});

async function apply(path: string, body: unknown, from = officer, by = second): Promise<string> {
  const requested = await from.post(`/v1/admin/compliance/${path}`, body);
  expect(requested.status).toBe(201);
  const id = idOf(requested);
  expect((await by.post(`/v1/admin/compliance/${path}/${id}/approve`)).status).toBe(201);
  expect((await from.post(`/v1/admin/compliance/${path}/${id}/execute`)).status).toBe(201);
  return id;
}

interface Estimate {
  status: string;
  certainty: string;
  reasons: string[];
  totalMinor: number | null;
  components: { type: string; amountMinor: number | null }[];
}
const estimate = async (country = 'FR') =>
  dataOf<Estimate>(
    await new Client(h).get(
      `/v1/products/${item.slug}/import-estimate?country=${country}&variantId=${item.variantId}&quantity=6`,
    ),
  );

beforeAll(async () => {
  h = await startHarness();
  officer = await staff(h, 'conf-a@example.test', 'compliance_manager');
  second = await staff(h, 'conf-b@example.test', 'compliance_manager');
  manager = await staff(h, 'conf-cat@example.test', 'catalog_manager');
  second2 = await staff(h, 'conf-cat2@example.test', 'catalog_manager');
  admin = await staff(h, 'conf-root@example.test', 'super_admin');
  item = await draftProduct(manager, 'TAX-1');
  const requested = await manager.post('/v1/admin/price-changes', {
    action: 'replace_tiers',
    productId: item.id,
    variantId: null,
    channel: 'wholesale',
    currency: 'EUR',
    tiers: [{ minQty: 6, maxQty: null, unitAmountMinor: 1000 }],
  });
  const id = idOf(requested);
  await second2.post(`/v1/admin/price-changes/${id}/approve`);
  await manager.post(`/v1/admin/price-changes/${id}/execute`);
  await manager.post(`/v1/admin/products/${item.id}/status`, { status: 'published' });
});
afterAll(async () => {
  await h.stop();
});

describe('conformité', () => {
  it('répond « sur devis » sans montant pour un pays sans règle', async () => {
    expect(await estimate('BR')).toMatchObject({
      status: 'quote_only',
      totalMinor: null,
      components: [],
    });
  });

  it('refuse par défaut les rôles sans permission et l’auto-approbation', async () => {
    const url = '/v1/admin/compliance/changes';
    expect((await manager.post(url, newRule('x-vat', 'vat', 1111))).status).toBe(403);
    expect((await new Client(h).get(url)).status).toBe(401);
    const id = idOf(await officer.post(url, newRule('x-self', 'vat', 1111)));
    expect((await officer.post(`${url}/${id}/approve`)).status).toBe(403);
    expect((await officer.post(`${url}/${id}/execute`)).status).toBe(409);
  });

  it('confirme un total après double contrôle des règles et du pays', async () => {
    await apply('changes', newRule('fr-vat', 'vat', 1111));
    await apply('changes', newRule('fr-duty', 'duty', 222));
    expect((await estimate()).totalMinor).toBeNull();
    await apply(
      'country-changes',
      { code: 'FR', salesStatus: 'open', requiredRuleTypes: ['vat', 'duty'], expectedRevision: 0 },
      admin,
      officer,
    );
    // 6 × 10,00 € : 2,22 % puis 11,11 %.
    expect(await estimate()).toMatchObject({
      status: 'confirmed',
      certainty: 'validated',
      totalMinor: 800,
    });
    const stored = await h.owner.query(
      `SELECT DISTINCT u.email_normalized AS email FROM trade_rule_version v
         JOIN "user" u ON u.id = v.validated_by`,
    );
    expect(stored.rows).toEqual([{ email: 'conf-b@example.test' }]);
    const audit = await h.owner.query(
      `SELECT 1 FROM audit_log WHERE action = 'customs_rule.changed'`,
    );
    expect(audit.rowCount).toBe(2);
  });

  it('refuse une demande de version périmée', async () => {
    const { rows } = await h.owner.query<{ id: string }>(
      `SELECT id FROM trade_rule WHERE key = 'fr-vat'`,
    );
    const next = (rateBps: number) => ({
      action: 'add_version',
      ruleId: rows[0]!.id,
      expectedVersion: 1,
      version: version(rateBps, { validFrom: '2025-01-01T00:00:00.000Z' }),
    });
    const url = '/v1/admin/compliance/changes';
    const stale = idOf(await officer.post(url, next(3333)));
    await second.post(`${url}/${stale}/approve`);
    await apply('changes', next(2222));
    expect((await officer.post(`${url}/${stale}/execute`)).status).toBe(409);
    expect((await estimate()).totalMinor).toBe(1466);
  });

  it('n’applique pas une règle expirée et alerte la conformité une seule fois', async () => {
    await h.owner.query(
      `UPDATE trade_rule_version SET valid_to = now() - interval '1 day'
        WHERE trade_rule_id = (SELECT id FROM trade_rule WHERE key = 'fr-duty')`,
    );
    const first = await estimate();
    expect(first).toMatchObject({ status: 'quote_only', totalMinor: null });
    expect(first.reasons).toContain('rule_expired');
    await estimate();
    const alerts = dataOf<{ id: string; kind: string }[]>(
      await officer.get('/v1/admin/compliance/alerts'),
    );
    expect(alerts).toMatchObject([{ kind: 'expired_rule' }]);
    const closed = await officer.call('PATCH', `/v1/admin/compliance/alerts/${alerts[0]!.id}`, {
      status: 'resolved',
    });
    expect(closed.status).toBe(200);
  });

  it('bloque un produit restreint dans le pays', async () => {
    const saved = await officer.call('PUT', `/v1/admin/compliance/products/${item.id}`, {
      originCountry: 'CN',
      restrictedCountries: ['FR'],
    });
    expect(saved.status).toBe(200);
    expect(await estimate()).toMatchObject({ status: 'blocked', totalMinor: null });
  });

  it('liste les pays des marchés et exige un motif pour en bloquer un', async () => {
    const registry = dataOf<{ code: string; region: string; salesStatus: string }[]>(
      await officer.get('/v1/admin/compliance/country-registry'),
    );
    expect(registry.find((c) => c.code === 'CM')).toEqual({
      code: 'CM',
      region: 'africa',
      salesStatus: 'quote_only',
    });
    expect(registry.find((c) => c.code === 'FR')?.salesStatus).toBe('open');
    expect(new Set(registry.map((c) => c.region))).toEqual(new Set(['europe', 'africa', 'asia']));
    const change = { code: 'FR', requiredRuleTypes: ['vat'], expectedRevision: 1 };
    const url = '/v1/admin/compliance/country-changes';
    expect((await admin.post(url, { ...change, salesStatus: 'blocked' })).status).toBe(400);
    await apply(
      'country-changes',
      { ...change, salesStatus: 'open', incoterms: ['DDP'] },
      admin,
      officer,
    );
    const { rows } = await h.owner.query(
      `SELECT incoterms, currencies FROM trade_country WHERE code = 'FR'`,
    );
    expect(rows).toEqual([{ incoterms: ['DDP'], currencies: [] }]);
  });

  it('interdit en base toute règle écrite sans approbation', async () => {
    await expect(
      h.appPool.query(
        `INSERT INTO trade_rule (key, country_code, rule_type, scope)
         VALUES ('direct', 'FR', 'vat', 'global')`,
      ),
    ).rejects.toThrow(/sans approbation/);
    await expect(h.appPool.query(`UPDATE trade_rule SET is_active = false`)).rejects.toThrow(
      /sans approbation/,
    );
  });
});
