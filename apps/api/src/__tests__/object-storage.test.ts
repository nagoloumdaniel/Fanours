// Stockage objet contre un faux serveur S3 en mémoire : aucun appel à un fournisseur.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObjectStorageConfig } from '../common/config.js';
import { s3Store } from '../common/object-store.js';
import { dataOf, idOf, staff } from './catalog-support.js';
import {
  ORIGIN,
  PASSWORD,
  registerVerified,
  startHarness,
  type Client,
  type Harness,
} from './support.js';

const objects = new Map<string, Buffer>();
const calls: { method: string; path: string; authorization: string; type: string }[] = [];
/** Statuts forcés, dans l'ordre, avant le comportement normal. */
let failures: number[] = [];
let server: Server;
let settings: ObjectStorageConfig;

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = request.url ?? '';
      const method = request.method ?? '';
      const authorization = request.headers.authorization ?? '';
      calls.push({ method, path, authorization, type: request.headers['content-type'] ?? '' });
      const forced = failures.shift();
      if (forced !== undefined) return void response.writeHead(forced).end();
      if (method === 'PUT') objects.set(path, Buffer.concat(chunks));
      else if (method === 'DELETE') objects.delete(path);
      else if (!objects.has(path)) return void response.writeHead(404).end();
      response.writeHead(200).end(method === 'GET' ? objects.get(path) : undefined);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  settings = {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    region: 'auto',
    publicBucket: 'fanours-public',
    privateBucket: 'fanours-private',
    accessKeyId: 'cle-de-test',
    secretAccessKey: 'secret-de-test',
  };
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  objects.clear();
  calls.length = 0;
  failures = [];
});

describe('adaptateur S3', () => {
  const onFailure = vi.fn();
  const store = () => s3Store(settings, 'private', onFailure, 1);
  beforeEach(() => onFailure.mockClear());

  it('écrit, relit et efface avec une requête signée', async () => {
    await store().put('business/a b', Buffer.from('contenu'), 'application/pdf');
    expect(await store().get('business/a b')).toEqual(Buffer.from('contenu'));
    await store().remove('business/a b');
    expect(await store().get('business/a b')).toBeNull();
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      path: '/fanours-private/business/a%20b',
      type: 'application/pdf',
    });
    for (const call of calls) {
      expect(call.authorization).toMatch(
        /^AWS4-HMAC-SHA256 Credential=cle-de-test\/\d{8}\/auto\/s3/,
      );
    }
  });

  it.each([429, 500, 503])('reprend après %i', async (status) => {
    failures = [status, status];
    await store().put('cle', Buffer.from('x'));
    expect(calls).toHaveLength(3);
    expect(objects.get('/fanours-private/cle')).toEqual(Buffer.from('x'));
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('abandonne après trois essais', async () => {
    failures = [500, 500, 500];
    await expect(store().get('cle')).rejects.toMatchObject({ code: 'upstream_unavailable' });
    expect(calls).toHaveLength(3);
    expect(onFailure).toHaveBeenCalledWith('GET', '500');
  });

  it('ne reprend pas un refus, qui n’est pas un fichier absent', async () => {
    failures = [403];
    await expect(store().get('cle')).rejects.toMatchObject({ code: 'upstream_unavailable' });
    expect(calls).toHaveLength(1);
    failures = [404];
    await expect(store().put('cle', Buffer.from('x'))).rejects.toThrow();
  });

  it('sous verrou, n’essaie qu’une fois', async () => {
    failures = [500];
    await expect(store().putOnce('cle', Buffer.from('x'))).rejects.toMatchObject({
      code: 'upstream_unavailable',
    });
    expect(calls).toHaveLength(1);
  });

  it('signale un serveur injoignable', async () => {
    const down = s3Store({ ...settings, endpoint: 'http://127.0.0.1:1' }, 'public', onFailure, 1);
    await expect(down.get('cle')).rejects.toMatchObject({ code: 'upstream_unavailable' });
    expect(onFailure).toHaveBeenCalledWith('GET', 'network');
  });
});

describe('API branchée sur le stockage objet', () => {
  let h: Harness;
  let manager: Client;
  let reviewer: Client;

  beforeAll(async () => {
    h = await startHarness({ objectStorage: settings });
    manager = await staff(h, 'images@example.test', 'catalog_manager');
    reviewer = await staff(h, 'conf@example.test', 'compliance_manager');
  });
  afterAll(async () => {
    await h.stop();
  });

  const send = (client: Client, path: string, type: string, body: Buffer) =>
    fetch(`${h.url}${path}`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        cookie: client.cookie,
        'x-csrf-token': client.csrf,
        'x-forwarded-for': client.ip,
        'content-type': type,
      },
      body: new Uint8Array(body),
    });

  const image = () =>
    sharp({ create: { width: 4, height: 2, channels: 3, background: '#d81b75' } })
      .png()
      .toBuffer() as Promise<Buffer>;

  it('met les images dans le bucket public et les sert par la même route', async () => {
    const sent = await send(manager, '/v1/admin/media', 'image/png', await image());
    expect(sent.status).toBe(201);
    const { storageKey } = dataOf<{ storageKey: string }>({ body: await sent.json() });
    const name = storageKey.replace('media/', '');
    expect([...objects.keys()]).toEqual([`/fanours-public/${name}`]);
    const read = await fetch(`${h.url}/v1/${storageKey}`);
    expect(read.status).toBe(200);
    expect(read.headers.get('content-type')).toBe('image/png');
    expect((await sharp(Buffer.from(await read.arrayBuffer())).metadata()).width).toBe(4);

    objects.clear();
    expect((await fetch(`${h.url}/v1/${storageKey}`)).status).toBe(404);
    failures = [403];
    expect((await fetch(`${h.url}/v1/${storageKey}`)).status).toBe(502);
    failures = [403];
    expect((await send(manager, '/v1/admin/media', 'image/png', await image())).status).toBe(502);
  });

  it('garde les justificatifs chiffrés dans le bucket privé, servis après autorisation', async () => {
    const buyer = await registerVerified(h, 'depot-s3@example.test');
    await buyer.post('/v1/auth/signin', { email: 'depot-s3@example.test', password: PASSWORD });
    await buyer.call('PUT', '/v1/business', {
      legalName: 'Société Fictive',
      tradeName: null,
      country: 'CM',
      address: '1 rue de l’Essai, Villedémo',
      taxId: 'FICTIF-001',
      phone: '+237 600 00 00 00',
      contactRole: 'Gérant',
    });
    const pdf = Buffer.from('%PDF-1.4\nregistre fictif\n%%EOF');
    const path = '/v1/business/documents?kind=company_registration&name=registre.pdf';

    failures = [500];
    expect((await send(buyer, path, 'application/pdf', pdf)).status).toBe(502);
    const kept = await h.owner.query('SELECT 1 FROM business_document');
    expect(kept.rowCount).toBe(0);

    const made = { body: await (await send(buyer, path, 'application/pdf', pdf)).json() };
    const [stored] = [...objects.keys()];
    expect(stored).toMatch(/^\/fanours-private\/business\/[0-9a-f-]{36}$/);
    expect(objects.get(stored!)!.includes(Buffer.from('registre'))).toBe(false);

    const account = dataOf<{ account: { id: string } }>(await buyer.get('/v1/business')).account;
    const linkPath = `/v1/admin/business-accounts/${account.id}/documents/${idOf(made)}/link`;
    expect((await buyer.post(linkPath)).status).toBe(403);
    const link = dataOf<{ url: string }>(await reviewer.post(linkPath)).url;
    // Un chemin de l'API, jamais une adresse du stockage.
    expect(link).toMatch(/^\/v1\/business-files\//);
    const file = await fetch(`${h.url}${link}`);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(pdf);
    expect((await fetch(`${h.url}${link.replace(/signature=\w+/, 'signature=0')}`)).status).toBe(
      404,
    );
    // La route publique ne lit que le bucket public.
    const name = stored!.split('/').at(-1)!;
    expect((await fetch(`${h.url}/v1/media/${name}.png`)).status).toBe(404);
    expect(calls.at(-1)!.path).toBe(`/fanours-public/${name}.png`);

    expect((await buyer.call('DELETE', `/v1/business/documents/${idOf(made)}`)).status).toBe(200);
    expect(objects.size).toBe(0);
  });
});

describe('dépôt sans antivirus sur une plateforme réelle', () => {
  const pdf = Buffer.from('%PDF-1.4\nregistre fictif\n%%EOF');

  async function deposit(allowUnscannedUploads: boolean) {
    const h = await startHarness({
      appEnv: 'staging',
      objectStorage: settings,
      allowUnscannedUploads,
    });
    try {
      const buyer = await registerVerified(h, 'scan@example.test');
      await buyer.post('/v1/auth/signin', { email: 'scan@example.test', password: PASSWORD });
      await buyer.call('PUT', '/v1/business', {
        legalName: 'Société Fictive',
        tradeName: null,
        country: 'CM',
        address: '1 rue de l’Essai, Villedémo',
        taxId: 'FICTIF-001',
        phone: '+237 600 00 00 00',
        contactRole: 'Gérant',
      });
      const response = await fetch(
        `${h.url}/v1/business/documents?kind=company_registration&name=registre.pdf`,
        {
          method: 'POST',
          headers: {
            origin: ORIGIN,
            cookie: buyer.cookie,
            'x-csrf-token': buyer.csrf,
            'x-forwarded-for': buyer.ip,
            'content-type': 'application/pdf',
          },
          body: new Uint8Array(pdf),
        },
      );
      return response.status;
    } finally {
      await h.stop();
    }
  }

  it('est refusé par défaut, sans rien écrire', async () => {
    expect(await deposit(false)).toBe(502);
    expect(objects.size).toBe(0);
  });

  it('passe quand le risque est accepté', async () => {
    expect(await deposit(true)).toBe(201);
    expect(objects.size).toBe(1);
  });
});
