import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import {
  PASSWORD,
  registerVerified,
  startHarness,
  uploadProof,
  userIdOf,
  type Client,
  type Harness,
} from './support.js';

let h: Harness;
let requester: Client;
let approver: Client;
let reviewer: Client;
let second: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

const rule = (extra: Record<string, unknown>) => ({
  action: 'customer_rule',
  productId: item.id,
  variantId: null,
  currency: 'EUR',
  minQty: 6,
  unitAmountMinor: null,
  discountBps: 1000,
  priority: 5,
  validTo: null,
  ...extra,
});

async function change(body: unknown, expected = 201): Promise<void> {
  const requested = await requester.post('/v1/admin/price-changes', body);
  expect(requested.status).toBe(201);
  const id = idOf(requested);
  await approver.post(`/v1/admin/price-changes/${id}/approve`);
  expect((await requester.post(`/v1/admin/price-changes/${id}/execute`)).status).toBe(expected);
}

async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  await client.post('/v1/cart/lines', { variantId: item.variantId, quantity: 6 });
  return client;
}

const unit = async (client: Client) =>
  dataOf<{ lines: { unitAmountMinor: number }[] }>(await client.get('/v1/cart')).lines[0]!
    .unitAmountMinor;

async function approve(client: Client, priceGroup: string): Promise<void> {
  await client.call('PUT', '/v1/business', {
    legalName: 'Société Fictive',
    country: 'CM',
    address: '1 rue de l’Essai',
    phone: '+237 600 00 00 00',
    contactRole: 'Gérant',
  });
  await uploadProof(h, client);
  const { account } = dataOf<{ account: { id: string } }>(await client.get('/v1/business'));
  const asked = await reviewer.post(`/v1/admin/business-accounts/${account.id}/approval`, {
    priceGroup,
    note: 'Vérifié',
  });
  const approval = `/v1/admin/business-approvals/${idOf(asked)}`;
  await second.post(`${approval}/approve`);
  expect((await reviewer.post(`${approval}/execute`)).status).toBe(201);
}

beforeAll(async () => {
  h = await startHarness();
  requester = await staff(h, 'prix-a@example.test', 'catalog_manager');
  approver = await staff(h, 'prix-b@example.test', 'catalog_manager');
  reviewer = await staff(h, 'conf-a@example.test', 'compliance_manager');
  second = await staff(h, 'conf-b@example.test', 'compliance_manager');
  item = await draftProduct(requester, 'GRP-1');
  await change({
    action: 'replace_tiers',
    productId: item.id,
    variantId: null,
    channel: 'wholesale',
    currency: 'EUR',
    tiers: [{ minQty: 6, maxQty: null, unitAmountMinor: 1000 }],
  });
  await requester.post(`/v1/admin/products/${item.id}/status`, { status: 'published' });
});
afterAll(async () => {
  await h.stop();
});

describe('prix de groupe', () => {
  it('ne vaut que pour un compte approuvé, et cède devant le prix du client', async () => {
    const member = await buyer('membre');
    const outsider = await buyer('autre');
    await change(rule({ priceGroup: 'revendeurs' }));
    expect(await unit(member)).toBe(1000);
    await approve(member, 'revendeurs');
    expect(await unit(member)).toBe(900);
    expect(await unit(outsider)).toBe(1000);

    // La règle propre au client l'emporte, quelle que soit la priorité chiffrée.
    await change(
      rule({ customerId: await userIdOf(h, 'membre@example.test'), discountBps: 500, priority: 9 }),
    );
    expect(await unit(member)).toBe(950);

    await member.call('PUT', '/v1/business', {
      legalName: 'Nouvelle raison sociale',
      country: 'CM',
      address: '1 rue de l’Essai',
      phone: '+237 600 00 00 00',
      contactRole: 'Gérant',
    });
    expect(await unit(member)).toBe(950);
  });

  it('exige une seule cible, et refuse à un membre du groupe de se l’accorder', async () => {
    const both = rule({
      priceGroup: 'revendeurs',
      customerId: await userIdOf(h, 'membre@example.test'),
    });
    expect((await requester.post('/v1/admin/price-changes', both)).status).toBe(400);
    expect((await requester.post('/v1/admin/price-changes', rule({}))).status).toBe(400);
    await approve(requester, 'equipe');
    await change(rule({ priceGroup: 'equipe' }), 403);
  });
});
