import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resendSender, type ResendOptions } from '../index.js';

interface Received {
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

const received: Received[] = [];
/** Statuts rendus dans l'ordre ; 0 : jamais de réponse. */
let statuses: number[] = [];
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      received.push({ path: request.url ?? '', headers: request.headers, body });
      const status = statuses.shift() ?? 200;
      if (status === 0) return;
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message: 'refus pour client@example.test' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  received.length = 0;
  statuses = [];
});

const mail = { to: 'client@example.test', subject: 'Objet', text: 'lien#token=jeton-secret' };
const send = (options: Partial<ResendOptions> = {}) =>
  resendSender({
    apiKey: 're_cle_de_test',
    from: 'Fanours <no-reply@example.test>',
    baseUrl,
    retryDelayMs: 1,
    ...options,
  })(mail, 'cle-1');

describe('Resend', () => {
  it('envoie le message avec la clé d’idempotence', async () => {
    await send();
    expect(received).toHaveLength(1);
    const [call] = received;
    expect(call!.path).toBe('/emails');
    expect(call!.headers.authorization).toBe('Bearer re_cle_de_test');
    expect(call!.headers['idempotency-key']).toBe('cle-1');
    expect(call!.headers['user-agent']).toBe('fanours-mail');
    expect(JSON.parse(call!.body)).toEqual({
      from: 'Fanours <no-reply@example.test>',
      to: ['client@example.test'],
      subject: 'Objet',
      text: 'lien#token=jeton-secret',
    });
  });

  it.each([429, 500, 503, 409])('reprend après %i avec la même clé', async (status) => {
    statuses = [status];
    await send();
    expect(received.map((call) => call.headers['idempotency-key'])).toEqual(['cle-1', 'cle-1']);
  });

  it.each([400, 401, 403, 422])('ne reprend pas après %i', async (status) => {
    statuses = [status];
    await expect(send()).rejects.toMatchObject({ name: `EmailSendFailed_${status}` });
    expect(received).toHaveLength(1);
  });

  it('abandonne après trois essais, sans rien recopier dans l’erreur', async () => {
    statuses = [500, 502, 503];
    const error = (await send().catch((caught: unknown) => caught)) as Error;
    expect(received).toHaveLength(3);
    expect(error.name).toBe('EmailSendFailed_503');
    const shown = `${error.name} ${error.message} ${error.stack} ${JSON.stringify(error)}`;
    for (const secret of ['client@example.test', 'jeton-secret', 're_cle_de_test']) {
      expect(shown).not.toContain(secret);
    }
  });

  it('borne l’attente d’un fournisseur muet', async () => {
    statuses = [0, 0];
    await expect(send({ attempts: 2, timeoutMs: 100 })).rejects.toMatchObject({
      name: 'EmailSendFailed_network',
    });
    expect(received).toHaveLength(2);
  });
});
