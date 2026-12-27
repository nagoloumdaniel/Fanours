// Le minimum de commande change à deux personnes, sur chaque chemin d'écriture.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let author: Client;
let approver: Client;
let compliance: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

beforeAll(async () => {
  h = await startHarness();
  author = await staff(h, 'min-a@example.test', 'catalog_manager');
  approver = await staff(h, 'min-b@example.test', 'catalog_manager');
  compliance = await staff(h, 'min-c@example.test', 'compliance_manager');
  item = await draftProduct(author, 'MIN-1');
});
afterAll(async () => {
  await h.stop();
});

const url = () => `/v1/admin/products/${item.id}`;
const patch = (body: unknown, variant = false) =>
  author.call('PATCH', `${url()}${variant ? `/variants/${item.variantId}` : ''}`, body);
const stored = async () =>
  dataOf<{ moq: number; orderMultiple: number; variants: { moq: number | null }[] }>(
    await author.get(url()),
  );
const ask = (moq: number | null, orderMultiple: number | null, variantId: string | null = null) =>
  author.post('/v1/admin/price-changes', {
    action: 'set_order_minimum',
    productId: item.id,
    variantId,
    moq,
    orderMultiple,
  });
const step = (who: Client, id: string, name: 'approve' | 'execute') =>
  who.post(`/v1/admin/price-changes/${id}/${name}`);

describe('minimum de commande', () => {
  it('refuse l’écriture directe sur le produit et la variante', async () => {
    for (const reply of [
      await patch({ moq: 12 }),
      // Le multiple seul relève aussi le minimum commandable (6 devient 1000).
      await patch({ orderMultiple: 1000 }),
      await patch({ moq: 1 }, true),
      await author.post(`${url()}/variants`, { sku: 'MIN-1-B', moq: 1 }),
    ]) {
      expect(reply.body.error.code).toBe('approval_required');
    }
    expect(await stored()).toMatchObject({ moq: 6, orderMultiple: 6 });
    // Un multiple qui ne change pas le minimum reste libre.
    expect((await patch({ orderMultiple: 3 })).status).toBe(200);
  });

  it('n’entre pas par la voie douanière à deux personnes', async () => {
    const reply = await compliance.post('/v1/admin/product-changes', {
      target: 'product',
      productId: item.id,
      input: { moq: 1 },
    });
    expect(reply.status).toBe(400);
  });

  it('s’applique après une seconde personne, produit et variante', async () => {
    const id = idOf(await ask(12, 6));
    expect((await step(author, id, 'approve')).body.error.code).toBe('self_approval_forbidden');
    expect((await step(author, id, 'execute')).status).toBe(409);
    expect((await stored()).moq).toBe(6);
    expect((await step(approver, id, 'approve')).status).toBe(201);
    expect((await step(author, id, 'execute')).status).toBe(201);
    expect(await stored()).toMatchObject({ moq: 12, orderMultiple: 6 });

    const forVariant = idOf(await ask(24, null, item.variantId));
    await step(approver, forVariant, 'approve');
    expect((await step(author, forVariant, 'execute')).status).toBe(201);
    expect((await stored()).variants[0]!.moq).toBe(24);
  });

  it('ouvre la vente au détail à deux personnes seulement', async () => {
    const both = ['wholesale', 'retail'];
    expect((await patch({ salesModes: both })).body.error.code).toBe('approval_required');
    const customs = await compliance.post('/v1/admin/product-changes', {
      target: 'product',
      productId: item.id,
      input: { salesModes: both },
    });
    expect(customs.status).toBe(400);
    // La fiche renvoie parfois la valeur en vigueur : rien ne change, c'est libre.
    expect((await patch({ salesModes: ['wholesale'] })).status).toBe(200);

    const { moq, orderMultiple } = await stored();
    const id = idOf(
      await author.post('/v1/admin/price-changes', {
        action: 'set_order_minimum',
        productId: item.id,
        variantId: null,
        moq,
        orderMultiple,
        salesModes: both,
      }),
    );
    expect((await step(approver, id, 'approve')).status).toBe(201);
    expect((await step(author, id, 'execute')).status).toBe(201);
    expect(await stored()).toMatchObject({ salesModes: both });
  });

  it('n’écrase pas une demande passée entre-temps', async () => {
    const first = idOf(await ask(30, 6));
    const second = idOf(await ask(60, 6));
    for (const id of [first, second]) await step(approver, id, 'approve');
    expect((await step(author, first, 'execute')).status).toBe(201);
    expect((await step(author, second, 'execute')).status).toBe(409);
    expect((await stored()).moq).toBe(30);
  });

  it('refuse une variante dont le produit a changé depuis la demande', async () => {
    const id = idOf(await ask(27, null, item.variantId));
    await step(approver, id, 'approve');
    // Libre car aucun minimum commandable ne bouge, mais la demande en dépend.
    expect((await patch({ orderMultiple: 3 })).status).toBe(200);
    expect((await step(author, id, 'execute')).status).toBe(409);
  });
});
