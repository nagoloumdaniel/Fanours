// Analyse antivirus : faux serveur clamd local, puis essai réel si CLAMAV_TEST_PORT est posé.
import { createHash, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clamdScanner } from '../common/antivirus.js';
import { staff } from './catalog-support.js';
import { uploadOrderDocument } from './shipment-support.js';
import {
  ORIGIN,
  PASSWORD,
  registerVerified,
  startHarness,
  type Client,
  type Harness,
} from './support.js';

type Mode = 'clean' | 'infected' | 'error' | 'garbage' | 'silent' | 'hangup';

let mode: Mode = 'clean';
let server: Server;
let port: number;
const received: { command: string; content: Buffer }[] = [];
const sockets = new Set<Socket>();

const REPLIES: Partial<Record<Mode, string>> = {
  clean: 'stream: OK\0',
  infected: 'stream: Essai-Signature FOUND\0',
  error: 'INSTREAM size limit exceeded. ERROR\0',
  garbage: 'stream: peut-être\0',
};

/** Lit « zINSTREAM\0 », puis des blocs préfixés de leur taille, jusqu'au bloc vide. */
function parse(data: Buffer): { command: string; content: Buffer } | null {
  const end = data.indexOf(0);
  if (end < 0) return null;
  const chunks: Buffer[] = [];
  for (let at = end + 1; at + 4 <= data.length; ) {
    const size = data.readUInt32BE(at);
    if (size === 0) {
      return { command: data.subarray(0, end).toString(), content: Buffer.concat(chunks) };
    }
    if (at + 4 + size > data.length) return null;
    chunks.push(data.subarray(at + 4, at + 4 + size));
    at += 4 + size;
  }
  return null;
}

beforeAll(async () => {
  server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    let data = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      const request = parse(data);
      if (!request) return;
      data = Buffer.alloc(0);
      received.push(request);
      if (mode === 'silent') return;
      if (mode === 'hangup') return void socket.destroy();
      socket.end(REPLIES[mode] ?? '');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  for (const socket of sockets) socket.destroy();
  server.close();
});
beforeEach(() => {
  mode = 'clean';
  received.length = 0;
});

describe('client clamd', () => {
  const scan = (content: Buffer, timeoutMs = 2000) =>
    clamdScanner({ host: '127.0.0.1', port, timeoutMs })(content);

  it('envoie tout le contenu en blocs, puis un bloc vide', async () => {
    const content = Buffer.alloc(200_000, 7);
    expect(await scan(content)).toEqual({ infected: false });
    expect(received[0]!.command).toBe('zINSTREAM');
    expect(received[0]!.content.equals(content)).toBe(true);
  });

  it('rend la signature d’un fichier infecté', async () => {
    mode = 'infected';
    expect(await scan(Buffer.from('x'))).toEqual({ infected: true, signature: 'Essai-Signature' });
  });

  it.each(['error', 'garbage', 'hangup'] as const)('échoue sur une réponse « %s »', async (m) => {
    mode = m;
    await expect(scan(Buffer.from('x'))).rejects.toThrow();
  });

  it('échoue quand le délai est dépassé', async () => {
    mode = 'silent';
    await expect(scan(Buffer.from('x'), 100)).rejects.toThrow('timeout');
  });

  it('échoue quand le serveur est injoignable', async () => {
    const down = clamdScanner({ host: '127.0.0.1', port: 1, timeoutMs: 2000 });
    await expect(down(Buffer.from('x'))).rejects.toThrow();
  });
});

const pdf = Buffer.from('%PDF-1.4\nregistre fictif\n%%EOF');

const send = (h: Harness, client: Client, path: string, type: string, body: Buffer) =>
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

const codeOf = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

async function businessBuyer(h: Harness, email: string): Promise<Client> {
  const buyer = await registerVerified(h, email);
  await buyer.post('/v1/auth/signin', { email, password: PASSWORD });
  await buyer.call('PUT', '/v1/business', {
    legalName: 'Société Fictive',
    tradeName: null,
    country: 'CM',
    address: '1 rue de l’Essai, Villedémo',
    taxId: 'FICTIF-001',
    phone: '+237 600 00 00 00',
    contactRole: 'Gérant',
  });
  return buyer;
}

const DOCUMENTS = '/v1/business/documents?kind=company_registration&name=registre.pdf';
const stored = (folder: string) => readdir(folder, { recursive: true }).catch(() => []);

describe('dépôts analysés', () => {
  const documentsDir = join(tmpdir(), `fanours-av-${randomUUID()}`);
  let h: Harness;
  let buyer: Client;
  let manager: Client;
  let logistics: Client;

  beforeAll(async () => {
    h = await startHarness({
      documentsDir,
      antivirus: { host: '127.0.0.1', port, timeoutMs: 500 },
    });
    buyer = await businessBuyer(h, 'analyse@example.test');
    manager = await staff(h, 'catalogue@example.test', 'catalog_manager');
    logistics = await staff(h, 'envoi@example.test', 'logistics_operator');
  });
  afterAll(async () => {
    await h.stop();
  });

  const image = () =>
    sharp({ create: { width: 4, height: 2, channels: 3, background: '#d81b75' } })
      .png()
      .toBuffer() as Promise<Buffer>;
  const documents = async () =>
    (await h.owner.query<{ scan_status: string }>('SELECT scan_status FROM business_document'))
      .rows;

  it('refuse un fichier infecté sur chaque dépôt, sans rien stocker, et le journalise', async () => {
    mode = 'infected';
    const refused = [
      await send(h, buyer, DOCUMENTS, 'application/pdf', pdf),
      await send(h, manager, '/v1/admin/media', 'image/png', await image()),
      await send(h, manager, '/v1/admin/catalog/import/preview', 'text/csv', Buffer.from('sku')),
      await send(h, manager, '/v1/admin/catalog/import', 'text/csv', Buffer.from('sku')),
    ];
    for (const response of refused) {
      expect(response.status).toBe(422);
      expect(await codeOf(response)).toBe('file_infected');
    }
    expect((await uploadOrderDocument(h, logistics, randomUUID(), 'cites')).status).toBe(422);

    expect(await documents()).toEqual([]);
    expect(await stored(documentsDir)).toEqual([]);
    const { rows } = await h.owner.query<{
      object_type: string;
      object_id: string;
      result: string;
      actor_id: string | null;
      metadata: Record<string, unknown>;
    }>(
      `SELECT object_type, object_id, result, actor_id, metadata FROM audit_log
        WHERE action = 'upload.infected'`,
    );
    expect(rows.map((row) => row.object_type).sort()).toEqual([
      'business_document',
      'catalog_import',
      'catalog_import',
      'media',
      'order_document',
    ]);
    const entry = rows.find((row) => row.object_type === 'business_document')!;
    expect(entry).toMatchObject({
      object_id: createHash('sha256').update(pdf).digest('hex'),
      result: 'denied',
      metadata: { threat: 'Essai-Signature', sizeBytes: pdf.length },
    });
    expect(entry.actor_id).not.toBeNull();
    expect(JSON.stringify(rows)).not.toContain('registre');
  });

  it.each(['silent', 'hangup', 'error'] as const)(
    'refuse le dépôt quand l’antivirus répond « %s »',
    async (m) => {
      mode = m;
      const response = await send(h, buyer, DOCUMENTS, 'application/pdf', pdf);
      expect(response.status).toBe(502);
      expect(await codeOf(response)).toBe('upstream_unavailable');
      expect((await send(h, manager, '/v1/admin/media', 'image/png', await image())).status).toBe(
        502,
      );
      expect(await documents()).toEqual([]);
      expect(await stored(documentsDir)).toEqual([]);
      expect(h.logs.join('')).toContain('scan.failed');
    },
  );

  it('accepte un fichier sain et note qu’il a été analysé', async () => {
    expect((await send(h, buyer, DOCUMENTS, 'application/pdf', pdf)).status).toBe(201);
    expect(received[0]!.content.equals(pdf)).toBe(true);
    expect(await documents()).toEqual([{ scan_status: 'clean' }]);
  });
});

describe('plateforme réelle avec antivirus', () => {
  // Hors local et test, rien ne s'écrit sur disque : un faux stockage qui accepte tout.
  let bucket: HttpServer;
  beforeAll(async () => {
    bucket = createHttpServer((request, response) => {
      request.resume().on('end', () => response.writeHead(200).end());
    });
    await new Promise<void>((resolve) => bucket.listen(0, '127.0.0.1', resolve));
  });
  afterAll(() => {
    bucket.closeAllConnections();
    bucket.close();
  });

  async function deposit(antivirusPort: number) {
    const h = await startHarness({
      appEnv: 'staging',
      objectStorage: {
        endpoint: `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`,
        region: 'auto',
        publicBucket: 'fanours-public',
        privateBucket: 'fanours-private',
        accessKeyId: 'cle-de-test',
        secretAccessKey: 'secret-de-test',
      },
      // Le risque accepté ne vaut que sans antivirus : une panne refuse quand même.
      allowUnscannedUploads: antivirusPort === 1,
      antivirus: { host: '127.0.0.1', port: antivirusPort, timeoutMs: 2000 },
    });
    try {
      const buyer = await businessBuyer(h, 'reel@example.test');
      return (await send(h, buyer, DOCUMENTS, 'application/pdf', pdf)).status;
    } finally {
      await h.stop();
    }
  }

  it('accepte un justificatif analysé sans dérogation', async () => {
    expect(await deposit(port)).toBe(201);
  });

  it('refuse quand l’antivirus est injoignable, même avec la dérogation', async () => {
    expect(await deposit(1)).toBe(502);
  });
});

// docker run -d -p 127.0.0.1:3310:3310 clamav/clamav:1.4, puis CLAMAV_TEST_PORT=3310.
const real = Number(process.env['CLAMAV_TEST_PORT']);

describe.skipIf(!real)('ClamAV réel', () => {
  const scan = clamdScanner({ host: '127.0.0.1', port: real, timeoutMs: 30_000 });
  // En deux morceaux : la chaîne de test complète ferait signaler ce fichier.
  const eicar = Buffer.from(
    'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR' + '-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
  );

  it('détecte la chaîne de test EICAR', async () => {
    const verdict = await scan(eicar);
    expect(verdict.infected && /eicar/i.test(verdict.signature)).toBe(true);
  });

  it('accepte un fichier sain de 10 Mo', async () => {
    expect(await scan(Buffer.alloc(10 * 1024 * 1024, 1))).toEqual({ infected: false });
  });
});
