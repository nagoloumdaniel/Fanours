import { describe, expect, it } from 'vitest';
import { resolveRule, type RuleTarget, type TradeRule } from './index.js';

const rule = (id: string, over: Partial<TradeRule> = {}, from = '2020-01-01'): TradeRule => ({
  id,
  key: id,
  scope: 'global',
  categoryId: null,
  productId: null,
  hsPrefix: null,
  ruleType: 'vat',
  priority: 100,
  isActive: true,
  versions: [
    {
      id: `${id}-v`,
      versionNo: 1,
      validFrom: new Date(from),
      validTo: null,
      calculationMode: 'none',
      taxableBase: 'goods',
      rateBps: null,
      rateLowBps: null,
      rateHighBps: null,
      amountMinor: null,
      thresholdMinor: null,
      currency: null,
      certainty: 'incomplete',
      note: null,
      reviewDueAt: null,
    },
  ],
  ...over,
});

const target: RuleTarget = {
  productId: 'p',
  categoryIds: [],
  hsCode: null,
  salesMode: 'wholesale',
  incoterm: 'DAP',
};
const pick = (rules: TradeRule[], over: Partial<RuleTarget> = {}) =>
  resolveRule(rules, 'vat', { ...target, ...over }, new Date('2026-06-01')).rule?.id ?? null;

describe('conditions et départage', () => {
  it('écarte une règle d’un autre canal ou d’un autre Incoterm', () => {
    const rules = [rule('detail', { salesMode: 'retail' }), rule('ddp', { incoterm: 'DDP' })];
    expect(pick(rules)).toBeNull();
    expect(pick(rules, { salesMode: 'retail' })).toBe('detail');
    expect(pick(rules, { incoterm: 'DDP' })).toBe('ddp');
  });

  it('écarte une règle liée à un Incoterm quand aucun n’est proposé', () => {
    expect(pick([rule('dap', { incoterm: 'DAP' })], { incoterm: null })).toBeNull();
  });

  it('préfère à priorité égale la règle la plus conditionnée', () => {
    const rules = [rule('a'), rule('b', { salesMode: 'wholesale' })];
    expect(pick(rules)).toBe('b');
    expect(pick([rule('a', { priority: 101 }), rules[1]!])).toBe('a');
  });

  it('préfère ensuite la version la plus récente, quel que soit l’ordre reçu', () => {
    const rules = [rule('a', {}, '2021-01-01'), rule('b', {}, '2025-01-01')];
    expect(pick(rules)).toBe('b');
    expect(pick([...rules].reverse())).toBe('b');
  });
});
