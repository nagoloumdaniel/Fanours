// Six cas chiffrés des composantes d'import (cahier §11.3). Taux irréels : aucun pays.
import { describe, expect, it } from 'vitest';
import {
  assessImport,
  type AssessInput,
  type RuleType,
  type TradeRule,
  type TradeRuleVersion,
} from './index.js';

const rule = (ruleType: RuleType, over: Partial<TradeRuleVersion>): TradeRule => ({
  id: ruleType,
  key: ruleType,
  scope: 'global',
  categoryId: null,
  productId: null,
  hsPrefix: null,
  ruleType,
  priority: 100,
  isActive: true,
  versions: [
    {
      id: `${ruleType}-v`,
      versionNo: 1,
      validFrom: new Date('2020-01-01'),
      validTo: null,
      calculationMode: 'percentage',
      taxableBase: 'goods',
      rateBps: 0,
      rateLowBps: null,
      rateHighBps: null,
      amountMinor: null,
      thresholdMinor: null,
      currency: null,
      certainty: 'validated',
      note: null,
      reviewDueAt: null,
      ...over,
    },
  ],
});
const percent = (type: RuleType, rateBps: number, over: Partial<TradeRuleVersion> = {}) =>
  rule(type, { rateBps, ...over });
const flat = (type: RuleType, amountMinor: number) =>
  rule(type, { calculationMode: 'flat_amount', rateBps: null, amountMinor, currency: 'EUR' });

const assess = (rules: TradeRule[], over: Partial<AssessInput> = {}) => {
  const result = assessImport({
    date: new Date('2026-06-01'),
    currency: 'EUR',
    country: { salesStatus: 'open', requiredRuleTypes: ['vat', 'duty'] },
    lines: [
      {
        productId: 'p',
        categoryIds: [],
        hsCode: null,
        restricted: false,
        goodsMinor: 20_000,
        quantity: 10,
      },
    ],
    shippingMinor: 3_000,
    insuranceMinor: 2_000,
    rules,
    ...over,
  });
  return {
    status: result.status,
    total: result.totalMinor,
    amounts: Object.fromEntries(result.components.map((c) => [c.ruleType, c.amountMinor])),
  };
};

describe('composantes d’import', () => {
  it('1. sous le seuil de la règle : exonéré', () => {
    const rules = [
      percent('duty', 500, { thresholdMinor: 20_000, currency: 'EUR' }),
      percent('vat', 1_000),
    ];
    expect(assess(rules)).toMatchObject({ total: 2_000, amounts: { duty: 0, vat: 2_000 } });
  });

  it('2. base marchandises et transport', () => {
    const rules = [percent('duty', 500), percent('vat', 1_000, { taxableBase: 'goods_shipping' })];
    expect(assess(rules).amounts).toEqual({ duty: 1_000, vat: 2_300 });
  });

  it('3. assurance comprise dans la base', () => {
    const rules = [
      percent('duty', 500),
      percent('vat', 1_000, { taxableBase: 'goods_shipping_insurance' }),
    ];
    expect(assess(rules).amounts['vat']).toBe(2_500);
  });

  it('4. TVA sur les droits, sans les compter deux fois', () => {
    const rules = [
      percent('duty', 500),
      percent('vat', 1_000, { taxableBase: 'goods_shipping_duty' }),
    ];
    expect(assess(rules)).toMatchObject({ total: 3_400, amounts: { duty: 1_000, vat: 2_400 } });
  });

  it('5. courtage et frais de dossier hors base taxable, ajoutés au total', () => {
    const rules = [
      percent('duty', 500),
      percent('vat', 1_000, { taxableBase: 'goods_shipping_duty' }),
      flat('flat_fee', 300),
      flat('brokerage', 1_250),
    ];
    expect(assess(rules)).toMatchObject({
      total: 4_950,
      amounts: { duty: 1_000, vat: 2_400, flat_fee: 300, brokerage: 1_250 },
    });
  });

  it('6. donnée manquante : aucun total, aucun zéro supposé', () => {
    const rules = [percent('duty', 500), percent('vat', 1_000, { taxableBase: 'goods_shipping' })];
    expect(assess(rules, { shippingMinor: null })).toEqual({
      status: 'quote_only',
      total: null,
      amounts: { duty: 1_000, vat: null },
    });
  });
});
