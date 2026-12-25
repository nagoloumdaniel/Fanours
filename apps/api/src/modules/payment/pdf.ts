// Reçus et avoirs en PDF, polices embarquées (latin, cyrillique, vietnamien, chinois).
import { createRequire } from 'node:module';
import {
  createTranslator,
  formatDate,
  formatMoney,
  type Locale,
  type MessageKey,
} from '@fanours/i18n';
import PDFDocument from 'pdfkit';

export interface DocumentData {
  readonly type: 'receipt' | 'credit_note';
  readonly number: string;
  readonly issuedAt: Date;
  readonly locale: Locale;
  readonly snapshot: DocumentSnapshot;
}

export interface DocumentSnapshot {
  /** Émis par le bac à sable : aucun argent n'a circulé. */
  readonly test: boolean;
  readonly orderNumber: string;
  readonly currency: string;
  readonly totalMinor: number;
  readonly buyer: readonly string[];
  readonly lines: readonly {
    readonly name: string;
    readonly sku: string;
    readonly quantity: number;
    readonly unitAmountMinor: number;
    readonly totalAmountMinor: number;
  }[];
  readonly amounts: readonly { readonly label: MessageKey; readonly amountMinor: number }[];
}

const require = createRequire(import.meta.url);
const SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'vietnamese', 'chinese-simplified'] as const;
const fontFile = (subset: string, weight: 400 | 700) =>
  require.resolve(`@fontsource/noto-sans-sc/files/noto-sans-sc-${subset}-${weight}-normal.woff`);

const MARGIN = 48;
const WIDTH = 595.28 - 2 * MARGIN;

interface TextStyle {
  readonly size?: number;
  readonly weight?: 400 | 700;
  readonly width?: number;
  readonly right?: boolean;
}

interface Font {
  hasGlyphForCodePoint(codePoint: number): boolean;
}

/** Page A4 et écriture multilingue, communes aux reçus et aux documents d'export. */
export function createSheet(title: string, date: Date, locale: Locale) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: { Title: title, Author: 'Fanours', CreationDate: date },
    lang: locale,
    displayTitle: true,
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const loaded = new Map<string, Font>();
  /** Charge le sous-ensemble et répond s'il dessine ce caractère. */
  const has = (subset: string, weight: 400 | 700, codePoint: number) => {
    const name = `${subset}-${weight}`;
    let font = loaded.get(name);
    if (!font) {
      doc.registerFont(name, fontFile(subset, weight));
      doc.font(name);
      font = (doc as unknown as { _font: { font: Font } })._font.font;
      loaded.set(name, font);
    }
    return font.hasGlyphForCodePoint(codePoint);
  };

  /** Une police ne couvre pas tout : le texte est découpé par police, puis mis à la ligne. */
  const write = (
    text: string,
    x: number,
    y: number,
    { size = 10, weight = 400, width = WIDTH, right = false }: TextStyle = {},
  ): number => {
    const lines: { font: string; text: string; width: number }[][] = [[]];
    let used = 0;
    let previous = 'latin';
    for (const char of text.replaceAll('\u202f', '\u00a0')) {
      const code = char.codePointAt(0)!;
      const subset = has(previous, weight, code)
        ? previous
        : (SUBSETS.find((name) => has(name, weight, code)) ?? 'latin');
      previous = subset;
      const font = `${subset}-${weight}`;
      const advance = doc.font(font).fontSize(size).widthOfString(char);
      if (used + advance > width && used > 0) {
        lines.push([]);
        used = 0;
      }
      const line = lines.at(-1)!;
      const last = line.at(-1);
      if (last?.font === font) {
        last.text += char;
        last.width += advance;
      } else line.push({ font, text: char, width: advance });
      used += advance;
    }
    const height = size * 1.5;
    lines.forEach((runs, row) => {
      let at = right ? x + width - runs.reduce((sum, run) => sum + run.width, 0) : x;
      for (const run of runs) {
        doc
          .font(run.font)
          .fontSize(size)
          .text(run.text, at, y + row * height, { lineBreak: false });
        at += run.width;
      }
    });
    return y + lines.length * height;
  };

  return {
    doc,
    write,
    margin: MARGIN,
    end: () => {
      doc.end();
      return done;
    },
  };
}

export function renderDocument(data: DocumentData): Promise<Buffer> {
  const { locale, snapshot } = data;
  const t = createTranslator(locale);
  const money = (amount: number) => formatMoney(amount, snapshot.currency, locale);
  const { doc, write, end } = createSheet(data.number, data.issuedAt, locale);

  let y = write('Fanours', MARGIN, MARGIN, { size: 20, weight: 700 });
  y = write(`${t(`invoice.type.${data.type}`)} ${data.number}`, MARGIN, y + 8, {
    size: 14,
    weight: 700,
  });
  if (snapshot.test) y = write(t('invoice.test'), MARGIN, y + 4, { weight: 700 });
  y = write(`${t('invoice.date')} : ${formatDate(data.issuedAt, locale)}`, MARGIN, y + 8);
  y = write(`${t('order.title')} : ${snapshot.orderNumber}`, MARGIN, y);
  y += 12;
  for (const line of snapshot.buyer) y = write(line, MARGIN, y);
  y += 16;

  const amount = (value: number, top: number, weight: 400 | 700 = 400) =>
    write(money(value), MARGIN + WIDTH - 130, top, { width: 130, right: true, weight });
  for (const line of snapshot.lines) {
    if (y > 740) {
      doc.addPage();
      y = MARGIN;
    }
    amount(line.totalAmountMinor, y);
    y = write(line.name, MARGIN, y, { width: WIDTH - 150 });
    y = write(`${line.quantity} × ${money(line.unitAmountMinor)} · ${line.sku}`, MARGIN, y, {
      size: 8,
      width: WIDTH - 150,
    });
    y += 6;
  }
  if (y > 660) {
    doc.addPage();
    y = MARGIN;
  }
  y += 8;
  for (const row of snapshot.amounts) {
    amount(row.amountMinor, y);
    y = write(t(row.label), MARGIN, y, { width: WIDTH - 150 });
  }
  amount(snapshot.totalMinor, y + 4, 700);
  y = write(t('invoice.total'), MARGIN, y + 4, { weight: 700, width: WIDTH - 150 });
  write(t('invoice.notFiscal'), MARGIN, y + 24, { size: 8 });

  return end();
}
