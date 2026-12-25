import { describe, expect, it } from 'vitest';
import { shipmentStatus, type ShipmentStatus } from '../shipment.js';

const at = (status: ShipmentStatus, hour: number) => ({
  status,
  occurredAt: new Date(Date.UTC(2026, 0, 1, hour)),
});

describe('état d’un envoi', () => {
  it('commence à l’étiquette créée', () => {
    expect(shipmentStatus([])).toBe('label_created');
  });

  it('suit la date du fait, pas l’ordre d’arrivée', () => {
    expect(shipmentStatus([at('in_transit', 9), at('handed_over', 8)])).toBe('in_transit');
  });

  it('revient en transit après la douane', () => {
    expect(shipmentStatus([at('customs_hold', 9), at('in_transit', 10)])).toBe('in_transit');
  });

  it('ne régresse pas après la livraison', () => {
    expect(shipmentStatus([at('delivered', 9), at('exception', 10)])).toBe('delivered');
    expect(shipmentStatus([at('delivered', 9), at('returned', 12)])).toBe('returned');
  });
});
