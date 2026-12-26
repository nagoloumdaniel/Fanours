import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, idOf, staff } from './catalog-support.js';
import {
  ORIGIN,
  PASSWORD,
  registerVerified,
  startHarness,
  uploadProof,
  type Client,
  type Harness,
} from './support.js';

let h: Harness;
let reviewer: Client;
let second: Client;
let support: Client;

interface Profile {
  id: string;
  status: string;
  priceGroup: string | null;
  reviewNote: string | null;
  infoRequested: boolean;
  documents: { id: string; kind: string; fileName: string; scanStatus: string }[];
}

const PDF = Buffer.from('%PDF-1.4\nregistre fictif\n%%EOF');
const profile = {
  legalName: 'Société Fictive',
  tradeName: null,
  country: 'CM',
  address: '1 rue de l’Essai, Villedémo',
  taxId: 'FICTIF-001',
  phone: '+237 600 00 00 00',
  contactRole: 'Gérant',
};

async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  return client;
}

async function upload(
  client: Client,
  body: Buffer,
  type = 'application/pdf',
  extra: Record<string, string> = {},
) {
  const response = await fetch(
    `${h.url}/v1/business/documents?kind=company_registration&name=registre.pdf`,
    {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        cookie: client.cookie,
        'x-csrf-token': client.csrf,
        'x-forwarded-for': client.ip,
        'content-type': type,
        ...extra,
      },
      body: new Uint8Array(body),
    },
  );
  return { status: response.status, body: await response.json() };
}

const mine = async (client: Client) =>
  dataOf<{ account: Profile | null }>(await client.get('/v1/business')).account;

beforeAll(async () => {
  h = await startHarness();
  reviewer = await staff(h, 'conf-a@example.test', 'compliance_manager');
  second = await staff(h, 'conf-b@example.test', 'compliance_manager');
  support = await staff(h, 'aide@example.test', 'support_agent');
});
afterAll(async () => {
  await h.stop();
});

describe('dépôt des justificatifs', () => {
  it('contrôle le contenu réel, la taille et garde le fichier chiffré hors du web', async () => {
    const client = await buyer('depot');
    expect(await mine(client)).toBeNull();
    expect((await upload(client, PDF)).status).toBe(404);
    expect((await client.call('PUT', '/v1/business', profile)).status).toBe(200);

    expect((await upload(client, Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    expect((await upload(client, PDF, 'image/png')).status).toBe(400);
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    expect((await upload(client, big)).status).toBe(413);
    expect((await upload(client, PDF, 'application/pdf', { 'x-csrf-token': 'x' })).status).toBe(
      403,
    );

    expect((await upload(client, PDF)).status).toBe(201);
    expect((await upload(client, PDF)).status).toBe(409);
    const account = (await mine(client))!;
    expect(account).toMatchObject({ status: 'pending', documents: [{ fileName: 'registre.pdf' }] });
    expect(account.documents[0]!.scanStatus).toBe('not_scanned');
    const { rows } = await h.owner.query<{ storage_key: string }>(
      'SELECT storage_key FROM business_document',
    );
    expect(rows[0]!.storage_key).toMatch(/^business\/[0-9a-f-]{36}$/);
  });

  it('ne sert un document qu’aux rôles autorisés, par un lien signé et court', async () => {
    const client = await buyer('lecture');
    await client.call('PUT', '/v1/business', profile);
    const other = Buffer.from('%PDF-1.4\nautre registre\n%%EOF');
    const made = await upload(client, other);
    const accountId = (await mine(client))!.id;
    const path = `/v1/admin/business-accounts/${accountId}/documents/${idOf(made)}/link`;

    expect((await client.post(path)).status).toBe(403);
    expect((await support.post(path)).status).toBe(403);
    const link = dataOf<{ url: string }>(await reviewer.post(path)).url;
    const file = await fetch(`${h.url}${link}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toContain('attachment');
    expect(Buffer.from(await file.arrayBuffer())).toEqual(other);
    expect((await fetch(`${h.url}${link.replace(/signature=\w/, 'signature=0')}x`)).status).toBe(
      404,
    );
    const audit = await h.owner.query(
      `SELECT 1 FROM audit_log WHERE action = 'business_document.read'`,
    );
    expect(audit.rowCount).toBe(1);
    expect((await client.call('DELETE', `/v1/business/documents/${idOf(made)}`)).status).toBe(200);
    expect((await mine(client))!.documents).toEqual([]);
  });
});

describe('corps de 10 Mo', () => {
  it('n’est lu qu’après la session, l’origine et le jeton', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1);
    const anonymous = await fetch(`${h.url}/v1/business/documents?kind=company_registration`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/pdf' },
      body: new Uint8Array(big),
    });
    expect(anonymous.status).toBe(401);
    const client = await buyer('lourd');
    expect(
      (await upload(client, big, 'application/pdf', { origin: 'https://evil.test' })).status,
    ).toBe(403);
  });
});

describe('revue humaine', () => {
  const approve = async (accountId: string, priceGroup: string | null) => {
    const asked = await reviewer.post(`/v1/admin/business-accounts/${accountId}/approval`, {
      priceGroup,
      note: 'Registre vérifié',
    });
    expect(asked.status).toBe(201);
    return `/v1/admin/business-approvals/${idOf(asked)}`;
  };

  it('exige deux personnes pour approuver, et la base le garantit', async () => {
    const client = await buyer('quatre-yeux');
    await client.call('PUT', '/v1/business', profile);
    await uploadProof(h, client);
    const id = (await mine(client))!.id;
    await expect(
      h.appPool.query(`UPDATE business_account SET status = 'approved' WHERE id = $1`, [id]),
    ).rejects.toThrow();

    const approval = await approve(id, 'revendeurs');
    expect((await reviewer.post(`${approval}/approve`)).status).toBe(403);
    expect((await second.post(`${approval}/approve`)).status).toBe(201);
    expect((await reviewer.post(`${approval}/execute`)).status).toBe(201);
    expect(await mine(client)).toMatchObject({ status: 'approved', priceGroup: 'revendeurs' });

    // Un dossier approuvé ne change pas de titulaire.
    await expect(
      h.appPool.query(`UPDATE business_account SET user_id = user_id WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });

    // Changer l'identité de l'entreprise rouvre la revue.
    await client.call('PUT', '/v1/business', { ...profile, legalName: 'Autre raison sociale' });
    expect(await mine(client)).toMatchObject({ status: 'pending' });
    const mail = await h.owner.query<{ template_key: string }>(
      `SELECT template_key FROM email_delivery WHERE user_id = (SELECT user_id FROM business_account WHERE id = $1)`,
      [id],
    );
    expect(mail.rows.map((row) => row.template_key)).toContain('business_approved');
  });

  it('exige un justificatif pour approuver, et le conserve ensuite', async () => {
    const client = await buyer('preuve');
    await client.call('PUT', '/v1/business', profile);
    const id = (await mine(client))!.id;
    const path = `/v1/admin/business-accounts/${id}/approval`;
    expect((await reviewer.post(path, { priceGroup: null, note: 'Vu' })).status).toBe(409);
    await uploadProof(h, client);
    const approval = await approve(id, null);
    await second.post(`${approval}/approve`);
    expect((await reviewer.post(`${approval}/execute`)).status).toBe(201);
    const document = (await mine(client))!.documents[0]!.id;
    const remove = () => client.call('DELETE', `/v1/business/documents/${document}`);
    expect((await remove()).status).toBe(409);
    // Rouvrir la revue ne permet pas d'effacer la pièce déjà retenue.
    await client.call('PUT', '/v1/business', { ...profile, taxId: 'FICTIF-002' });
    expect((await remove()).status).toBe(409);
    expect((await mine(client))!.documents).toHaveLength(1);
  });

  it('refuse d’exécuter une approbation sur un dossier modifié depuis', async () => {
    const client = await buyer('modifie');
    await client.call('PUT', '/v1/business', profile);
    await uploadProof(h, client);
    const id = (await mine(client))!.id;
    const approval = await approve(id, null);
    await second.post(`${approval}/approve`);
    await client.call('PUT', '/v1/business', { ...profile, taxId: 'FICTIF-999' });
    expect((await reviewer.post(`${approval}/execute`)).status).toBe(409);
  });

  it('ne laisse pas une personne seule lever une suspension', async () => {
    const client = await buyer('suspendu');
    await client.call('PUT', '/v1/business', profile);
    await uploadProof(h, client);
    const id = (await mine(client))!.id;
    const path = `/v1/admin/business-accounts/${id}/decision`;
    await reviewer.post(path, { decision: 'suspended', note: 'Contrôle en cours' });
    for (const decision of ['needs_information', 'rejected'] as const) {
      expect((await reviewer.post(path, { decision, note: 'Levée' })).status).toBe(409);
    }
    expect(await mine(client)).toMatchObject({ status: 'suspended' });
    // La levée passe par l'approbation, donc par deux personnes.
    const approval = await approve(id, null);
    await second.post(`${approval}/approve`);
    expect((await reviewer.post(`${approval}/execute`)).status).toBe(201);
    expect(await mine(client)).toMatchObject({ status: 'approved' });
  });

  it('accepte une pièce d’un compte suspendu, la levée restant à deux', async () => {
    const client = await buyer('suspendu-sans-piece');
    await client.call('PUT', '/v1/business', profile);
    const id = (await mine(client))!.id;
    const path = `/v1/admin/business-accounts/${id}/decision`;
    await reviewer.post(path, { decision: 'suspended', note: 'Contrôle en cours' });
    const made = await upload(client, Buffer.from('%PDF-1.4\npièce tardive\n%%EOF'));
    expect(made.status).toBe(201);
    // Le dépôt ne lève rien, et une pièce ne se retire pas pendant la suspension.
    expect(await mine(client)).toMatchObject({ status: 'suspended' });
    expect((await client.call('DELETE', `/v1/business/documents/${idOf(made)}`)).status).toBe(409);
    const approval = await approve(id, null);
    expect((await reviewer.post(`${approval}/approve`)).status).toBe(403);
    await second.post(`${approval}/approve`);
    expect((await reviewer.post(`${approval}/execute`)).status).toBe(201);
    expect(await mine(client)).toMatchObject({ status: 'approved' });
  });

  it('motive les refus et les demandes de pièces, et suspend', async () => {
    const client = await buyer('refus');
    await client.call('PUT', '/v1/business', profile);
    const id = (await mine(client))!.id;
    const path = `/v1/admin/business-accounts/${id}/decision`;
    expect((await reviewer.post(path, { decision: 'rejected', note: '' })).status).toBe(400);
    expect((await support.post(path, { decision: 'rejected', note: 'Non' })).status).toBe(403);
    await reviewer.post(path, { decision: 'needs_information', note: 'Ajoutez le registre.' });
    expect(await mine(client)).toMatchObject({
      status: 'pending',
      infoRequested: true,
      reviewNote: 'Ajoutez le registre.',
    });
    await reviewer.post(path, { decision: 'suspended', note: 'Contrôle en cours' });
    expect(await mine(client)).toMatchObject({ status: 'suspended' });
    expect((await client.call('PUT', '/v1/business', profile)).status).toBe(409);

    const queue = dataOf<{ accounts: { id: string; status: string }[] }>(
      await reviewer.get('/v1/admin/business-accounts'),
    );
    expect(queue.accounts.map((a) => a.id)).toContain(id);
    const file = dataOf<{ history: { action: string }[] }>(
      await reviewer.get(`/v1/admin/business-accounts/${id}`),
    );
    expect(file.history.map((entry) => entry.action)).toEqual([
      'submitted',
      'needs_information',
      'suspended',
    ]);
  });
});
