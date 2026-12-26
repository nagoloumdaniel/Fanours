// Images publiques : réencodées sans métadonnées, sous quota.
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { ORIGIN, startHarness, userIdOf, type Client, type Harness } from './support.js';

let h: Harness;
let manager: Client;

beforeAll(async () => {
  h = await startHarness();
  manager = await staff(h, 'media@example.test', 'catalog_manager');
});
afterAll(async () => {
  await h.stop();
});

const upload = (body: Buffer) =>
  fetch(`${h.url}/v1/admin/media`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      cookie: manager.cookie,
      'x-csrf-token': manager.csrf,
      'content-type': 'image/jpeg',
    },
    body: new Uint8Array(body),
  });

// TypeScript 5.6 ne lit pas `Buffer<ArrayBuffer>` des types de sharp.
const photo = () =>
  sharp({ create: { width: 4, height: 2, channels: 3, background: '#d81b75' } })
    .withExif({ IFD0: { Copyright: 'secret' }, IFD3: { GPSLatitudeRef: 'N' } })
    .jpeg()
    .toBuffer() as Promise<Buffer>;

describe('images du catalogue', () => {
  it('retire les métadonnées et refuse un faux fichier image', async () => {
    const original = await photo();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const sent = await upload(original);
    expect(sent.status).toBe(201);
    const { storageKey } = dataOf<{ storageKey: string }>({ body: await sent.json() });
    const read = await fetch(`${h.url}/v1/${storageKey}`);
    const kept = await sharp(Buffer.from(await read.arrayBuffer())).metadata();
    expect(kept.exif).toBeUndefined();
    expect(kept.width).toBe(4);
    expect((await upload(Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]))).status).toBe(400);
  });

  it('arrête au quota quotidien du compte', async () => {
    const key = `ratelimit:media:${await userIdOf(h, 'media@example.test')}`;
    for (let n = 0; n < 200; n += 1) await h.redis.zadd(key, Date.now(), `seed-${n}`);
    expect((await upload(await photo())).status).toBe(429);
  });
});
