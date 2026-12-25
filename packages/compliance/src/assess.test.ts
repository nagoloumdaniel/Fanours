import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assessImport, type AssessInput, type TradeRule, type TradeRuleVersion } from './index.js';

// Taux d'essai volontairement irréels : aucun ne décrit un pays.
const version = (over: Partial<TradeRuleVersion> = {}): TradeRuleVersion => ({
  id: 'v1',
  versionNo: 1,
  validFrom: new Date('2020-01-01'),
  validTo: null,
  calculationMode: 'percentage',
  taxableBase: 'goods',
  rateBps: 1111,
  rateLowBps: null,
  rateHighBps: null,
  amountMinor: null,
  thresholdMinor: null,
  currency: null,
  certainty: 'validated',
  note: null,
  reviewDueAt: null,
  ...over,
});

const rule = (
  id: string,
  ruleType: TradeRule['ruleType'],
  versions: readonly TradeRuleVersion[],
  over: Partial<TradeRule> = {},
): TradeRule => ({
  id,
  key: id,
  scope: 'global',
  categoryId: null,
  productId: null,
  hsPrefix: null,
  ruleType,
  priority: 100,
  isActive: true,
  versions,
  ...over,
});

const duty = (over: Partial<TradeRuleVersion> = {}) =>
  rule('duty', 'duty', [version({ id: 'duty-v', rateBps: 222, ...over })]);
const vat = (over: Partial<TradeRuleVersion> = {}) =>
  rule('vat', 'vat', [version({ id: 'vat-v', ...over })]);

const input = (over: Partial<AssessInput> = {}): AssessInput => ({
  date: new Date('2026-06-01'),
  currency: 'EUR',
  country: { salesStatus: 'open', requiredRuleTypes: ['vat', 'duty'] },
  lines: [
    {
      productId: 'p1',
      categoryIds: ['c1'],
      hsCode: null,
      restricted: false,
      goodsMinor: 100_000,
      quantity: 10,
    },
  ],
  shippingMinor: null,
  insuranceMinor: null,
  rules: [vat(), duty()],
  ...over,
});

const amounts = (result: ReturnType<typeof assessImport>) =>
  result.components.map((c) => [c.ruleType, c.amountMinor]);

describe('assessImport', () => {
  it('confirme un total quand chaque règle exigée est validée et en vigueur', () => {
    const result = assessImport(input());
    expect(result.status).toBe('confirmed');
    expect(result.certainty).toBe('validated');
    expect(amounts(result)).toEqual([
      ['duty', 2220],
      ['vat', 11_110],
    ]);
    expect(result.totalMinor).toBe(13_330);
  });

  it('ajoute les droits à la base quand la règle le demande', () => {
    const result = assessImport(
      input({ rules: [vat({ taxableBase: 'goods_shipping_duty' }), duty()], shippingMinor: 0 }),
    );
    // 11,11 % de 100 000 + 2 220.
    expect(amounts(result)[1]).toEqual(['vat', 11_357]);
  });

  it.each([
    ['pays inconnu', { country: null }, 'country_unknown'],
    [
      'pays sur devis',
      { country: { salesStatus: 'quote_only' as const, requiredRuleTypes: ['vat'] as const } },
      'country_quote_only',
    ],
    ['règle absente', { rules: [vat()] }, 'rule_missing'],
    ['règle estimée', { rules: [vat({ certainty: 'estimated' }), duty()] }, 'rule_not_validated'],
  ])('%s : devis seulement, aucun total', (_name, over, reason) => {
    const result = assessImport(input(over));
    expect(result.status).toBe('quote_only');
    expect(result.reasons).toContain(reason);
    expect(result.totalMinor).toBeNull();
  });

  it('donne une fourchette pour une règle estimée', () => {
    const estimated = duty({ certainty: 'estimated', rateLowBps: 100, rateHighBps: 300 });
    const result = assessImport(input({ rules: [vat(), estimated] }));
    expect(result).toMatchObject({ lowMinor: 12_110, highMinor: 14_110, certainty: 'estimated' });
  });

  it('n’applique jamais une version expirée ni la règle générale à sa place, et alerte', () => {
    const expired = rule('vat-cat', 'vat', [version({ validTo: new Date('2026-01-01') })], {
      scope: 'category',
      categoryId: 'c1',
    });
    const result = assessImport(input({ rules: [vat(), expired, duty()] }));
    expect(result.status).toBe('quote_only');
    expect(result.reasons).toContain('rule_expired');
    expect(result.components.map((c) => c.ruleType)).toEqual(['duty']);
    expect(result.alerts).toEqual([
      { ruleId: 'vat-cat', kind: 'expired_rule', severity: 'warning' },
    ]);
    expect(result.lowMinor).toBeNull();
  });

  it('ignore une version future et une règle retirée', () => {
    const future = rule('vat-new', 'vat', [version({ validFrom: new Date('2027-01-01') })], {
      priority: 500,
    });
    const retired = { ...vat({ rateBps: 9999 }), id: 'old', priority: 900, isActive: false };
    const result = assessImport(input({ rules: [future, retired, vat(), duty()] }));
    expect(result.totalMinor).toBe(13_330);
  });

  it('préfère la portée produit, puis code HS, puis catégorie', () => {
    const at = (id: string, rateBps: number, over: Partial<TradeRule>) =>
      rule(id, 'vat', [version({ id, rateBps })], over);
    const rules = [
      vat(),
      duty(),
      at('cat', 100, { scope: 'category', categoryId: 'c1' }),
      at('hs', 200, { scope: 'hs_prefix', hsPrefix: '6912' }),
    ];
    const lines = [{ ...input().lines[0]!, hsCode: '691200' }];
    expect(amounts(assessImport(input({ rules, lines })))[1]).toEqual(['vat', 2000]);
    const product = at('prod', 300, { scope: 'product', productId: 'p1' });
    expect(amounts(assessImport(input({ rules: [...rules, product], lines })))[1]).toEqual([
      'vat',
      3000,
    ]);
    // Sans code HS validé, une règle par code HS rend le résultat incertain.
    const unknown = assessImport(input({ rules }));
    expect(unknown.reasons).toContain('hs_code_missing');
    expect(unknown.totalMinor).toBeNull();
  });

  it('bloque un produit restreint ou interdit', () => {
    const ban = rule('ban', 'prohibition', [
      version({ calculationMode: 'none', rateBps: null, certainty: 'estimated' }),
    ]);
    expect(assessImport(input({ rules: [vat(), duty(), ban] })).status).toBe('blocked');
    const lines = [{ ...input().lines[0]!, restricted: true }];
    expect(assessImport(input({ lines })).reasons).toContain('product_restricted');
  });

  it('juge le seuil sur tout l’envoi, jamais ligne par ligne', () => {
    const line = { ...input().lines[0]!, goodsMinor: 600 };
    const lines = [line, { ...line, productId: 'p2' }];
    const threshold = duty({ thresholdMinor: 1000, currency: 'EUR' });
    const result = assessImport(input({ lines, rules: [vat(), threshold] }));
    expect(amounts(result)[0]).toEqual(['duty', 27]);
    const below = assessImport(input({ lines: [line], rules: [vat(), threshold] }));
    expect(amounts(below)[0]).toEqual(['duty', 0]);
  });

  it('ne convertit jamais une devise et ne devine pas le transport', () => {
    const flat = duty({
      calculationMode: 'flat_amount',
      rateBps: null,
      amountMinor: 500,
      currency: 'USD',
    });
    expect(assessImport(input({ rules: [vat(), flat] })).totalMinor).toBeNull();
    const shipped = vat({ taxableBase: 'goods_shipping' });
    expect(assessImport(input({ rules: [shipped, duty()] })).totalMinor).toBeNull();
  });

  it('applique un forfait une seule fois par envoi', () => {
    const line = input().lines[0]!;
    const fee = rule('fee', 'flat_fee', [
      version({
        id: 'fee-v',
        calculationMode: 'flat_amount',
        rateBps: null,
        amountMinor: 700,
        currency: 'EUR',
      }),
    ]);
    const result = assessImport(
      input({ lines: [line, { ...line, productId: 'p2' }], rules: [vat(), duty(), fee] }),
    );
    expect(amounts(result).filter(([type]) => type === 'flat_fee')).toEqual([['flat_fee', 700]]);
  });
});

describe('garde-fou', () => {
  it('ne contient aucun taux ni seuil en dur dans le code', () => {
    const directory = fileURLToPath(new URL('.', import.meta.url));
    for (const file of readdirSync(directory).filter((name) => !name.endsWith('.test.ts'))) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/(rate|rateBps|threshold|vat|duty)\w*\s*[:=]\s*\d/i);
    }
  });
});

describe('conditions du pays', () => {
  const country = (over: object) => ({
    salesStatus: 'open' as const,
    requiredRuleTypes: ['vat', 'duty'] as const,
    ...over,
  });

  it('passe en devis pour un Incoterm ou une devise non activés', () => {
    const result = assessImport(
      input({ incoterm: 'DDP', country: country({ incoterms: ['DAP'], currencies: ['XAF'] }) }),
    );
    expect(result.status).toBe('quote_only');
    expect(result.reasons).toEqual(['incoterm_not_enabled', 'currency_not_enabled']);
  });

  it('accepte l’Incoterm activé et liste les documents du pays', () => {
    const result = assessImport(
      input({
        incoterm: 'DAP',
        country: country({ incoterms: ['DAP'], currencies: [], requiredDocuments: ['essai'] }),
      }),
    );
    expect(result.status).toBe('confirmed');
    expect(result.documents).toEqual(['essai']);
  });

  it('passe en devis quand le pays exige un identifiant fiscal', () => {
    const result = assessImport(input({ country: country({ taxIdRequired: true }) }));
    expect(result.reasons).toEqual(['tax_id_required']);
  });
});

describe('avertissement', () => {
  it('s’affiche sans changer le statut ni le montant', () => {
    const warning = rule('w', 'warning', [
      version({ id: 'w-v', calculationMode: 'none', rateBps: null, note: 'Essai' }),
    ]);
    const result = assessImport(input({ rules: [vat(), duty(), warning] }));
    expect(result.status).toBe('confirmed');
    expect(result.warnings).toEqual(['Essai']);
    expect(result.totalMinor).toBe(assessImport(input()).totalMinor);
  });
});
