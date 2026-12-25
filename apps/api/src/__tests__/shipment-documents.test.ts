import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '@fanours/i18n';
import {
  classify,
  paidOrder,
  shipmentBody,
  shippingWorld,
  type ShippingWorld,
} from './shipment-support.js';
import { documentRows, renderShipmentDocument } from '../modules/shipment/export-documents.js';
import { dataOf } from './catalog-support.js';
import { startHarness, type Harness } from './support.js';

const dossier = {
  sandbox: true,
  orderNumber: 'FO-2026-000001',
  currency: 'EUR',
  incoterm: 'DAP',
  exporter: { name: 'Vendeur fictif', address: '1 rue Fictive', country: 'CN' },
  declarant: { name: 'Déclarant fictif', country: 'FR' },
  importer: { name: 'Acheteur', address: '2 rue Fictive', country: 'FR', taxId: null },
  lines: [
    {
      orderLineId: 'x',
      description: 'Tasse 陶瓷',
      sku: 'DEMO',
      quantity: 48,
      valueMinor: 9600,
      netWeightG: 24_000,
      hsCode: '691110',
      origin: 'CN',
    },
  ],
  packages: [
    {
      number: 1,
      weightG: 30_000,
      lengthMm: 400,
      widthMm: 300,
      heightMm: 200,
      valueMinor: 9600,
      items: [{ orderLineId: 'x', quantity: 48 }],
    },
  ],
  totalValueMinor: 9600,
  shippingMinor: 5000,
  netWeightG: 24_000,
  grossWeightG: 30_000,
  declaredAt: '2026-12-01T00:00:00.000Z',
};

describe('contenu des documents d’export', () => {
  const text = (kind: 'commercial_invoice' | 'packing_list') =>
    documentRows(kind, dossier, 'fr-FR')
      .map((row) => row.text)
      .join('\n');

  it('reprend les données validées et se distingue d’une facture fiscale', () => {
    const invoice = text('commercial_invoice');
    for (const part of ['691110', 'CN', 'Vendeur fictif', 'Acheteur', '96,00', 'DAP']) {
      expect(invoice).toContain(part);
    }
    expect(invoice).toContain('pas une facture fiscale');
    expect(invoice).toContain('DOCUMENT D’ESSAI');
    const packing = text('packing_list');
    expect(packing).toContain('400 × 300 × 200 mm');
    expect(packing).toContain('48 × Tasse 陶瓷');
  });

  it('se rend en PDF dans les trois langues', async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const pdf = await renderShipmentDocument('packing_list', dossier, locale);
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    }
  });
});

describe('téléchargement', () => {
  let h: Harness;
  let world: ShippingWorld;

  beforeAll(async () => {
    h = await startHarness();
    world = await shippingWorld(h);
  });
  afterAll(async () => {
    await h.stop();
  });

  it('passe par un lien signé, rendu au propriétaire et à l’équipe', async () => {
    const { client, id } = await paidOrder(h, world, 'papiers');
    const link = `/v1/orders/${id}/shipment/documents/commercial_invoice`;
    // Sans envoi, aucun document.
    expect((await client.post(link, {})).status).toBe(404);
    await world.sender.post(`/v1/admin/orders/${id}/confirm`);
    await classify(h, world.variantId, '691110');
    await world.logistics.post(`/v1/admin/orders/${id}/shipment`, await shipmentBody(world, id));

    const { url } = dataOf<{ url: string }>(await client.post(link, {}));
    const file = await fetch(`${h.url}${url}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(file.headers.get('x-robots-tag')).toBe('noindex');
    // La signature vaut pour ce document seulement.
    const swapped = url.replace('commercial_invoice', 'packing_list');
    expect((await fetch(`${h.url}${swapped}`)).status).toBe(404);

    const other = await paidOrder(h, world, 'voisine');
    expect((await other.client.post(link, {})).status).toBe(404);
    expect((await other.client.post(`/v1/admin${link.slice(3)}`, {})).status).toBe(403);
    expect((await world.logistics.post(`/v1/admin${link.slice(3)}`, {})).status).toBe(200);
  });
});
