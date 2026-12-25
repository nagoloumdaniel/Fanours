import { Client, enroll, grant, type Harness } from './support.js';

export async function staff(harness: Harness, email: string, role: string): Promise<Client> {
  const { client } = await enroll(harness, email);
  await grant(harness, email, role);
  return client;
}

export const product = (sku: string, overrides: Record<string, unknown> = {}) => ({
  sku,
  salesModes: ['wholesale'],
  moq: 6,
  orderMultiple: 6,
  originCountry: 'CN',
  netWeightG: 100,
  grossWeightG: 120,
  lengthMm: 100,
  widthMm: 80,
  heightMm: 40,
  ...overrides,
});

export const idOf = (reply: { body: unknown }) => (reply.body as { data: { id: string } }).data.id;

export const dataOf = <T>(reply: { body: unknown }) => (reply.body as { data: T }).data;

/** Produit complet, encore en brouillon, sans prix. */
export async function draftProduct(manager: Client, sku: string, categoryId: string | null = null) {
  const created = await manager.post('/v1/admin/products', product(sku, { categoryId }));
  if (created.status !== 201) throw new Error(`produit refusé : ${created.status}`);
  const id = idOf(created);
  const slug = sku.toLowerCase();
  for (const locale of ['fr-FR', 'en', 'zh-CN']) {
    const saved = await manager.call('PUT', `/v1/admin/products/${id}/translations/${locale}`, {
      name: `Produit d'essai ${sku}`,
      slug,
      shortDesc: 'Article synthétique',
    });
    if (saved.status !== 200) throw new Error(`traduction refusée : ${saved.status}`);
  }
  const variant = await manager.post(`/v1/admin/products/${id}/variants`, { sku: `${sku}-A` });
  return { id, slug, variantId: idOf(variant) };
}

export { Client };
