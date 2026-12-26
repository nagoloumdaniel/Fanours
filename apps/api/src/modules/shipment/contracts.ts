import { ORDER_STATUSES, SHIPMENT_STATUSES } from '@fanours/domain';
import { SUPPORTED_LOCALES } from '@fanours/i18n';
import { z } from 'zod';
import { EXPORT_DOCUMENT_KINDS } from './export-documents.js';

export const documentKind = z.enum(EXPORT_DOCUMENT_KINDS);
export const documentLocale = z.enum(SUPPORTED_LOCALES);
export const linkBody = z.strictObject({ locale: documentLocale.optional() });
export const link = z.strictObject({ url: z.string() });

const text = (max: number) => z.string().trim().min(1).max(max);
const size = z.number().int().min(1).max(100_000);
const party = z.strictObject({
  name: text(200),
  address: text(500),
  country: z.string().regex(/^[A-Z]{2}$/),
  taxId: text(60).optional(),
});

export const dispatchBody = z.strictObject({
  /** Vendeur et déclarant : saisis, l'application n'invente aucune identité légale. */
  exporter: party,
  declarant: z.strictObject({ name: text(200), country: z.string().regex(/^[A-Z]{2}$/) }),
  packages: z
    .array(
      z.strictObject({
        weightG: z.number().int().min(1).max(10_000_000),
        lengthMm: size,
        widthMm: size,
        heightMm: size,
        items: z
          .array(z.strictObject({ orderLineId: z.uuid(), quantity: z.number().int().min(1) }))
          .min(1)
          .max(200),
      }),
    )
    .min(1)
    .max(50),
});
export type DispatchBody = z.infer<typeof dispatchBody>;

/** Le fichier est le corps brut ; son nom d'exigence et sa référence l'accompagnent. */
export const orderDocumentQuery = z.strictObject({
  name: text(200),
  reference: text(200),
  fileName: text(200),
});

export const sandboxEvent = z.strictObject({
  status: z.enum(SHIPMENT_STATUSES),
  location: z.string().max(200).optional(),
});

const tracked = z.strictObject({
  id: z.uuid(),
  carrier: z.string(),
  trackingNumber: z.string(),
  status: z.enum(SHIPMENT_STATUSES),
  sandbox: z.boolean(),
  /** Plage estimée, jamais une promesse de date. */
  estimatedFrom: z.string(),
  estimatedTo: z.string(),
  events: z.array(
    z.strictObject({
      status: z.enum(SHIPMENT_STATUSES),
      at: z.iso.datetime(),
      location: z.string().nullable(),
    }),
  ),
});

/** Schéma non strict : il écarte le dossier d'export, réservé à l'équipe. */
export const buyerShipment = z.strictObject({ shipment: z.object(tracked.shape).nullable() });

export const board = z.strictObject({
  orders: z.array(
    z.strictObject({
      orderId: z.uuid(),
      number: z.string(),
      status: z.enum(ORDER_STATUSES),
      country: z.string(),
      createdAt: z.iso.datetime(),
      trackingNumber: z.string().nullable(),
      shipmentStatus: z.enum(SHIPMENT_STATUSES).nullable(),
    }),
  ),
});

export const adminShipment = z.strictObject({
  order: z.strictObject({
    number: z.string(),
    status: z.enum(ORDER_STATUSES),
    country: z.string(),
    incoterm: z.string(),
  }),
  lines: z.array(
    z.strictObject({
      orderLineId: z.uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int(),
    }),
  ),
  documents: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      reference: z.string(),
      fileName: z.string(),
      validated: z.boolean(),
    }),
  ),
  shipment: tracked.extend({ dossier: z.record(z.string(), z.unknown()).optional() }).nullable(),
});
