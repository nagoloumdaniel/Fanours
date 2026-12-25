import { describe, expect, it } from 'vitest';
import { newCorrelationId, parseTraceparent } from '../correlation.js';

const trace = 'a'.repeat(32);
const span = 'b'.repeat(16);

describe('parseTraceparent', () => {
  it('lit le bit sampled et non la valeur entiere des drapeaux', () => {
    expect(parseTraceparent(`00-${trace}-${span}-03`)?.sampled).toBe(true);
    expect(parseTraceparent(`00-${trace}-${span}-02`)?.sampled).toBe(false);
  });

  it('refuse les identifiants tout a zero', () => {
    expect(parseTraceparent(`00-${'0'.repeat(32)}-${span}-01`)).toBeNull();
    expect(parseTraceparent(`00-${trace}-${'0'.repeat(16)}-01`)).toBeNull();
  });
});

describe('newCorrelationId', () => {
  it('produit un UUIDv7 horodate et unique', () => {
    const before = Date.now();
    const id = newCorrelationId();
    const after = Date.now();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const time = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
    expect(time).toBeGreaterThanOrEqual(before);
    expect(time).toBeLessThanOrEqual(after);
    expect(newCorrelationId()).not.toBe(id);
  });
});
