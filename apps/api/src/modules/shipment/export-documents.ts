// Facture commerciale d'export et liste de colisage, tirées du dossier figé à la remise.
// La déclaration d'export et le certificat d'origine sont délivrés par des autorités :
// l'application ne les fabrique pas.
import { createTranslator, formatDate, formatMoney, type Locale } from '@fanours/i18n';
import { createSheet } from '../payment/pdf.js';

export const EXPORT_DOCUMENT_KINDS = ['commercial_invoice', 'packing_list'] as const;
export type ExportDocumentKind = (typeof EXPORT_DOCUMENT_KINDS)[number];

interface Party {
  readonly name: string;
  readonly address: string;
  readonly country: string;
  readonly taxId?: string | null | undefined;
}

export interface ExportDossier {
  readonly sandbox: boolean;
  readonly orderNumber: string;
  readonly currency: string;
  readonly incoterm: string;
  readonly exporter: Party;
  readonly importer: Party;
  readonly declarant: { readonly name: string; readonly country: string };
  readonly lines: readonly {
    readonly description: string;
    readonly sku: string;
    readonly quantity: number;
    readonly valueMinor: number;
    readonly netWeightG: number;
    readonly hsCode: string | null;
    readonly origin: string | null;
    readonly orderLineId?: string;
  }[];
  readonly packages: readonly {
    readonly number: number;
    readonly weightG: number;
    readonly lengthMm: number;
    readonly widthMm: number;
    readonly heightMm: number;
    readonly valueMinor: number;
    readonly items: readonly { readonly orderLineId: string; readonly quantity: number }[];
  }[];
  readonly totalValueMinor: number;
  readonly shippingMinor: number;
  readonly netWeightG: number;
  readonly grossWeightG: number;
  readonly declaredAt: string;
}

export interface Row {
  readonly text: string;
  readonly bold?: boolean;
  /** Espace avant la ligne. */
  readonly gap?: boolean;
}

export function documentRows(
  kind: ExportDocumentKind,
  dossier: ExportDossier,
  locale: Locale,
): Row[] {
  const t = createTranslator(locale);
  const money = (amount: number) => formatMoney(amount, dossier.currency, locale);
  const kg = (grams: number) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilogram' }).format(grams / 1000);
  const rows: Row[] = [];
  const add = (text: string, style: Omit<Row, 'text'> = {}) => rows.push({ text, ...style });

  add(`${t(`shipmentDoc.${kind}`)} ${dossier.orderNumber}`, { bold: true, gap: true });
  if (dossier.sandbox) add(t('invoice.test'), { bold: true });
  add(`${t('invoice.date')} : ${formatDate(new Date(dossier.declaredAt), locale)}`);
  add(`${t('shipmentDoc.incoterm')} : ${dossier.incoterm}`);
  for (const [role, party] of [
    ['exporter', dossier.exporter],
    ['importer', dossier.importer],
  ] as const) {
    add(t(`shipmentDoc.${role}`), { bold: true, gap: true });
    add(party.name);
    add(`${party.address} · ${party.country}`);
    if (party.taxId) add(`${t('shipmentDoc.taxId')} : ${party.taxId}`);
  }
  add(`${t('shipmentDoc.declarant')} : ${dossier.declarant.name} · ${dossier.declarant.country}`, {
    gap: true,
  });

  if (kind === 'commercial_invoice') {
    for (const line of dossier.lines) {
      add(`${line.quantity} × ${line.description}`, { gap: true });
      add(
        [
          line.sku,
          `${t('shipmentDoc.hsCode')} ${line.hsCode ?? '-'}`,
          `${t('shipmentDoc.origin')} ${line.origin ?? '-'}`,
          money(line.valueMinor),
        ].join(' · '),
      );
    }
    add(`${t('shipmentDoc.goodsValue')} : ${money(dossier.totalValueMinor)}`, {
      bold: true,
      gap: true,
    });
    add(`${t('checkout.shippingCost')} : ${money(dossier.shippingMinor)}`);
    add(t('shipmentDoc.notFiscal'), { gap: true });
  } else {
    const named = new Map(dossier.lines.map((line) => [line.orderLineId, line.description]));
    for (const parcel of dossier.packages) {
      const { number, lengthMm, widthMm, heightMm } = parcel;
      add(t('shipmentDoc.parcel', { number }), { bold: true, gap: true });
      add(`${lengthMm} × ${widthMm} × ${heightMm} mm · ${kg(parcel.weightG)}`);
      for (const item of parcel.items) {
        add(`${item.quantity} × ${named.get(item.orderLineId) ?? dossier.lines[0]!.description}`);
      }
    }
    add(`${t('shipmentDoc.netWeight')} : ${kg(dossier.netWeightG)}`, { gap: true });
    add(`${t('shipmentDoc.grossWeight')} : ${kg(dossier.grossWeightG)}`);
  }
  return rows;
}

export function renderShipmentDocument(
  kind: ExportDocumentKind,
  dossier: ExportDossier,
  locale: Locale,
): Promise<Buffer> {
  const sheet = createSheet(`${kind}-${dossier.orderNumber}`, new Date(dossier.declaredAt), locale);
  let y = sheet.write('Fanours', sheet.margin, sheet.margin, { size: 20, weight: 700 });
  for (const row of documentRows(kind, dossier, locale)) {
    if (y > 760) {
      sheet.doc.addPage();
      y = sheet.margin;
    }
    y = sheet.write(row.text, sheet.margin, y + (row.gap ? 10 : 0), {
      weight: row.bold ? 700 : 400,
    });
  }
  return sheet.end();
}
