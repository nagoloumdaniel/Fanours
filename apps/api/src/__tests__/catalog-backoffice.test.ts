import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, staff } from './catalog-support.js';
import { ORIGIN, startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let manager: Client;
let marketing: Client;

interface Row {
  sku: string;
  status: string;
  issues: string[];
}

const send = async (client: Client, path: string, body: string | Uint8Array, type: string) => {
  const response = await fetch(`${h.url}${path}`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      cookie: client.cookie,
      'x-csrf-token': client.csrf,
      'x-forwarded-for': client.ip,
      'content-type': type,
    },
    body: body as string,
  });
  return { status: response.status, body: (await response.json()) as { data: never } };
};

const header =
  'sku,title_fr,moq,order_multiple,origin_country,net_weight_g,gross_weight_g,length_mm,width_mm,height_mm';
const file = [
  header,
  'IMP-1,"=Tasse, bleue",6,6,CN,100,120,10,10,10',
  'IMP-2,,0,6,CN,100,120,10,10,10',
  'OLD-1,Déjà là,6,6,CN,100,120,10,10,10',
].join('\n');

beforeAll(async () => {
  h = await startHarness();
  manager = await staff(h, 'cat-bo@example.test', 'catalog_manager');
  marketing = await staff(h, 'mk-bo@example.test', 'marketing_manager');
  await draftProduct(manager, 'OLD-1');
});
afterAll(async () => {
  await h.stop();
});

describe('import et export du catalogue', () => {
  it('contrôle sans rien écrire', async () => {
    const reply = await send(manager, '/v1/admin/catalog/import/preview', file, 'text/csv');
    expect(reply.status).toBe(200);
    const { rows } = reply.body.data as { rows: Row[] };
    expect(rows.map((r) => r.status)).toEqual(['new', 'invalid', 'existing']);
    expect(rows[1]!.issues).toEqual(expect.arrayContaining(['moq', 'title_fr']));
    const count = await h.owner.query(`SELECT 1 FROM product WHERE sku LIKE 'IMP-%'`);
    expect(count.rowCount).toBe(0);
  });

  it('crée seulement les nouveaux SKU, et un second envoi ne change rien', async () => {
    const first = await send(manager, '/v1/admin/catalog/import', file, 'text/csv');
    expect(first.body.data).toEqual({ created: 1, skipped: 2 });
    const second = await send(manager, '/v1/admin/catalog/import', file, 'text/csv');
    expect(second.body.data).toEqual({ created: 0, skipped: 3 });
    const old = await h.owner.query<{ name: string }>(
      `SELECT t.name FROM product p JOIN product_translation t ON t.product_id = p.id
        WHERE p.sku = 'OLD-1' AND t.locale = 'fr-FR'`,
    );
    expect(old.rows[0]!.name).toBe("Produit d'essai OLD-1");
    expect((await send(marketing, '/v1/admin/catalog/import', file, 'text/csv')).status).toBe(403);
  });

  it('neutralise les formules à l’export', async () => {
    const reply = await manager.get('/v1/admin/catalog/export');
    expect(dataOf<{ csv: string }>(reply).csv).toContain('"\'=Tasse, bleue"');
  });

  it('signale un export coupé', async () => {
    const whole = await manager.get('/v1/admin/catalog/export');
    expect(dataOf<{ truncated: boolean }>(whole).truncated).toBe(false);
    await h.owner.query(
      `INSERT INTO product (sku, sales_modes, moq, order_multiple, origin_country, net_weight_g,
         gross_weight_g, length_mm, width_mm, height_mm)
       SELECT 'ZZ-' || n, sales_modes, moq, order_multiple, origin_country, net_weight_g,
         gross_weight_g, length_mm, width_mm, height_mm
       FROM product, generate_series(1, 5000) n WHERE sku = 'OLD-1'`,
    );
    const cut = await manager.get('/v1/admin/catalog/export');
    expect(dataOf<{ truncated: boolean }>(cut).truncated).toBe(true);
    await h.owner.query(`DELETE FROM product WHERE sku LIKE 'ZZ-%'`);
  });

  it('cherche un produit par début de SKU ou par nom', async () => {
    const found = dataOf<{ sku: string }[]>(await manager.get('/v1/admin/products?q=tasse'));
    expect(found.map((p) => p.sku)).toEqual(['IMP-1']);
    expect(dataOf<unknown[]>(await manager.get('/v1/admin/products?q=%25'))).toEqual([]);
  });
});

describe('images publiques', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );

  it('accepte une image reconnue à son contenu et la sert sans session', async () => {
    const sent = await send(manager, '/v1/admin/media', png, 'image/png');
    expect(sent.status).toBe(201);
    const { storageKey } = sent.body.data as { storageKey: string };
    const read = await fetch(`${h.url}/v1/${storageKey}`);
    expect(read.status).toBe(200);
    expect(read.headers.get('content-type')).toBe('image/png');
    // Réencodée : même format, pas les mêmes octets.
    expect(
      Buffer.from(await read.arrayBuffer())
        .subarray(1, 4)
        .toString(),
    ).toBe('PNG');
  });

  it('refuse un PDF, un faux type et tout chemin hors du dossier public', async () => {
    const pdf = await send(manager, '/v1/admin/media', '%PDF-1.4', 'application/pdf');
    expect(pdf.status).toBe(400);
    const fake = await send(manager, '/v1/admin/media', '<svg></svg>', 'image/png');
    expect(fake.status).toBe(400);
    expect((await fetch(`${h.url}/v1/media/..%2Fsecret.pdf`)).status).toBe(404);
  });
});
