import { z } from 'zod';
import { text } from '../../common/input.js';
import { country } from '../compliance/contracts.js';

export const DOCUMENT_KINDS = [
  'company_registration',
  'tax_certificate',
  'import_license',
  'power_of_attorney',
] as const;
export const BUSINESS_STATUSES = ['pending', 'approved', 'rejected', 'suspended'] as const;

const line = (max: number) => text().trim().min(1).max(max);
const optional = (max: number) =>
  text()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((value) => value || null);

export const priceGroup = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const profileInput = z.strictObject({
  legalName: line(200),
  tradeName: optional(200),
  country,
  address: line(500),
  taxId: optional(60),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ().-]{6,30}$/),
  contactRole: line(80),
});
export type ProfileInput = z.infer<typeof profileInput>;

export const uploadQuery = z.strictObject({
  kind: z.enum(DOCUMENT_KINDS),
  name: line(200),
});

export const approvalInput = z.strictObject({
  priceGroup: priceGroup.nullable().default(null),
  note: line(2000),
});

/** La demande stockée : elle vise le dossier tel qu'il a été lu. */
export const approvalPayload = z.strictObject({
  businessAccountId: z.uuid(),
  priceGroup: priceGroup.nullable(),
  revision: z.iso.datetime(),
  note: z.string(),
});

export const decisionInput = z.strictObject({
  decision: z.enum(['rejected', 'needs_information', 'suspended']),
  /** Motif, montré à l'entreprise. */
  note: line(2000),
});

const document = z.strictObject({
  id: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS),
  fileName: z.string(),
  sizeBytes: z.number().int(),
  scanStatus: z.string(),
  uploadedAt: z.iso.datetime(),
});

export const account = z.strictObject({
  id: z.uuid(),
  legalName: z.string(),
  tradeName: z.string().nullable(),
  country: z.string(),
  address: z.string(),
  taxId: z.string().nullable(),
  phone: z.string(),
  contactRole: z.string(),
  status: z.enum(BUSINESS_STATUSES),
  priceGroup: z.string().nullable(),
  reviewNote: z.string().nullable(),
  infoRequested: z.boolean(),
  updatedAt: z.iso.datetime(),
  documents: z.array(document),
});

export const mine = z.strictObject({ account: account.nullable() });

export const queue = z.strictObject({
  accounts: z.array(
    z.strictObject({
      id: z.uuid(),
      legalName: z.string(),
      country: z.string(),
      status: z.enum(BUSINESS_STATUSES),
      infoRequested: z.boolean(),
      updatedAt: z.iso.datetime(),
    }),
  ),
});

export const file = z.strictObject({
  account,
  /** Documents déjà déposés sous un autre compte : à vérifier par la personne qui décide. */
  sharedDocumentIds: z.array(z.uuid()),
  history: z.array(
    z.strictObject({
      action: z.string(),
      actorId: z.uuid(),
      note: z.string().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});
