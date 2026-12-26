import { describe, expect, it } from 'vitest';
import { sign } from '../modules/payment/provider.js';
import { sandboxCarrier, shippingProviderFor } from '../modules/shipment/provider.js';

const SECRET = 'secret de test du transporteur';
const event = {
  id: 'evt-1',
  trackingNumber: 'SBX0001',
  status: 'in_transit',
  occurredAt: '2026-12-01T10:00:00.000Z',
};
const signed = (body: string) => sign(SECRET, body, Math.floor(Date.now() / 1000));

describe('transporteur', () => {
  it('n’existe qu’en local et en test', () => {
    for (const appEnv of ['staging', 'production'] as const) {
      expect(() => sandboxCarrier(SECRET, appEnv)).toThrow(/interdit/);
      expect(
        shippingProviderFor({ appEnv, shippingProvider: 'sandbox', shippingWebhookSecret: SECRET }),
      ).toBeNull();
    }
    expect(
      shippingProviderFor({
        appEnv: 'local',
        shippingProvider: 'un-transporteur',
        shippingWebhookSecret: SECRET,
      }),
    ).toBeNull();
  });

  it('rend le même numéro de suivi pour la même référence', async () => {
    const carrier = sandboxCarrier(SECRET, 'test');
    const first = await carrier.createShipment({ reference: 'FO-1' });
    expect(await carrier.createShipment({ reference: 'FO-1' })).toEqual(first);
    expect(first.trackingNumber).toMatch(/^SBX[0-9A-F]{16}$/);
  });

  it('n’accepte qu’un message signé, au statut connu', () => {
    const carrier = sandboxCarrier(SECRET, 'test');
    const body = JSON.stringify(event);
    expect(carrier.verifyWebhook(body, signed(body))).toEqual(event);
    expect(carrier.verifyWebhook(body, signed(`${body} `))).toBeNull();
    expect(carrier.verifyWebhook(body, undefined)).toBeNull();
    const unknown = JSON.stringify({ ...event, status: 'teleported' });
    expect(carrier.verifyWebhook(unknown, signed(unknown))).toBeNull();
  });
});
