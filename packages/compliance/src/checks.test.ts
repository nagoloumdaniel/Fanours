import { describe, expect, it } from 'vitest';
import {
  DispatchBlockedError,
  assertDispatchable,
  runDispatchChecks,
  type DispatchInput,
} from './index.js';

const parcel = (id: string, valueMinor: number, weightG: number) => ({ id, valueMinor, weightG });
const base: DispatchInput = {
  lines: [
    { productId: 'p1', valueMinor: 50_000, netWeightG: 9_000, hsCode: '000000', origin: 'CN' },
  ],
  packages: [parcel('a', 50_000, 10_000)],
  thresholdMinor: null,
  requiredDocuments: ['facture'],
  providedDocuments: ['facture'],
  prohibitedProductIds: [],
};
const codes = (over: Partial<DispatchInput>) =>
  runDispatchChecks({ ...base, ...over }).map((f) => f.code);
const line = (over: object) => ({ lines: [{ ...base.lines[0]!, ...over }] });

describe('contrôles avant expédition', () => {
  it('ne signale rien sur un dossier complet et cohérent', () => {
    expect(codes({})).toEqual([]);
    expect(() => assertDispatchable(base)).not.toThrow();
  });

  it('bloque une valeur déclarée différente de la valeur payée', () => {
    expect(codes({ packages: [parcel('a', 49_999, 10_000)] })).toEqual(['value_mismatch']);
    expect(codes({ packages: [parcel('a', 50_001, 10_000)] })).toEqual(['value_mismatch']);
  });

  it('bloque un poids déclaré sous le poids net des articles', () => {
    expect(codes({ packages: [parcel('a', 50_000, 8_999)] })).toEqual(['weight_incoherent']);
  });

  it('bloque des colis tous sous un seuil que l’envoi dépasse', () => {
    const packages = [parcel('a', 25_000, 5_000), parcel('b', 25_000, 5_000)];
    expect(codes({ packages, thresholdMinor: 30_000 })).toEqual(['split_shipment_suspected']);
    expect(codes({ packages, thresholdMinor: 60_000 })).toEqual([]);
    expect(codes({ packages, thresholdMinor: null })).toEqual([]);
    expect(codes({ thresholdMinor: 60_000 })).toEqual([]);
  });

  it('bloque document manquant, code HS non confirmé et produit interdit', () => {
    expect(codes({ providedDocuments: [] })).toEqual(['missing_required_document']);
    expect(codes(line({ hsCode: null }))).toEqual(['hs_not_confirmed']);
    expect(codes({ prohibitedProductIds: ['p1'] })).toEqual(['prohibited_product']);
    expect(() => assertDispatchable({ ...base, providedDocuments: [] })).toThrow(
      DispatchBlockedError,
    );
  });

  it('alerte sans bloquer quand l’origine manque', () => {
    const input = { ...base, ...line({ origin: null }) };
    expect(runDispatchChecks(input)).toEqual([
      { code: 'origin_missing', severity: 'warning', relatedIds: ['p1'] },
    ]);
    expect(() => assertDispatchable(input)).not.toThrow();
  });
});
