import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, hashToken, newOpaqueToken, withTransaction } from '../client.js';
import { session, user } from '../schema.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;

beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database.stop();
});

describe('session', () => {
  it('stocke le hash du token, puis la revocation', async () => {
    const orm = createDb(database.pool);
    const [created] = await orm
      .insert(user)
      .values({ email: 'a@b.com', emailNormalized: 'a@b.com' })
      .returning({ id: user.id });
    const token = newOpaqueToken();
    await orm.insert(session).values({
      userId: created!.id,
      tokenHash: hashToken(token),
      absoluteExpiresAt: new Date(Date.now() + 3_600_000),
    });
    const [stored] = await orm.select().from(session);
    expect(stored?.tokenHash).toBe(hashToken(token));
    expect(stored?.tokenHash).not.toBe(token);

    await orm
      .update(session)
      .set({ revokedAt: new Date(), revokedReason: 'rotated' })
      .where(eq(session.id, stored!.id));
    const [revoked] = await orm.select().from(session);
    expect(revoked?.revokedAt).toBeInstanceOf(Date);
    expect(revoked?.revokedReason).toBe('rotated');
  });

  it('annule toutes les ecritures d une transaction en echec', async () => {
    const orm = createDb(database.pool);
    await expect(
      withTransaction(orm, async (tx) => {
        await tx.insert(user).values({ email: 'c@d.com', emailNormalized: 'c@d.com' });
        throw new Error('abandon');
      }),
    ).rejects.toThrow('abandon');
    const rows = await orm.select().from(user).where(eq(user.emailNormalized, 'c@d.com'));
    expect(rows).toEqual([]);
  });
});
