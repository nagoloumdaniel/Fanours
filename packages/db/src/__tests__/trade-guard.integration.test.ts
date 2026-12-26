import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
const people: string[] = [];

beforeAll(async () => {
  database = await startDatabase();
  for (const id of [randomUUID(), randomUUID()]) {
    await database.pool.query(
      'INSERT INTO "user" (id, email, email_normalized) VALUES ($1, $2, $2)',
      [id, `${id}@x.fr`],
    );
    people.push(id);
  }
});
afterAll(async () => {
  await database.stop();
});

/** Écrit sous le rôle applicatif, avec une demande exécutée dans la même transaction. */
async function asApp(kind: string, payload: object, statement: string): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO admin_action_approval
         (kind, payload, payload_hash, requested_by, correlation_id, expires_at)
       VALUES ($1, $2, repeat('a', 64), $3, 't', now() + interval '1 hour') RETURNING id`,
      [kind, JSON.stringify(payload), people[0]],
    );
    const id = rows[0]!.id;
    await client.query(
      `UPDATE admin_action_approval SET approval_status = 'approved', approved_by = $2
        WHERE id = $1`,
      [id, people[1]],
    );
    await client.query(
      `UPDATE admin_action_approval SET approval_status = 'executed', execution_ref = $2
        WHERE id = $1`,
      [id, randomUUID()],
    );
    await client.query('SET LOCAL ROLE fanours_app');
    await client.query(statement, [id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const REFUSED = /contenu different/;
const country = { code: 'FR', salesStatus: 'open', requiredRuleTypes: ['vat'], reason: null };

describe('le déclencheur douanier couvre les conditions ajoutées après lui', () => {
  const insertCountry = (columns: string, values: string) =>
    `INSERT INTO trade_country (code, sales_status, required_rule_types, approval_id${columns})
     VALUES ('FR', 'open', '{vat}', $1${values})`;

  it.each([
    ['incoterms', `'{DDP}'`],
    ['currencies', `'{EUR}'`],
    ['restricted_categories', `'{${randomUUID()}}'`],
    ['required_documents', `'{piece}'`],
    ['tax_id_required', 'true'],
    ['status_reason', `'autre'`],
  ])('refuse un pays dont %s ne figure pas dans la demande', async (column, value) => {
    await expect(
      asApp('country_suspension', country, insertCountry(`, ${column}`, `, ${value}`)),
    ).rejects.toThrow(REFUSED);
  });

  it('accepte le contenu approuvé, puis refuse une dérive à la mise à jour', async () => {
    await asApp(
      'country_suspension',
      { ...country, incoterms: ['DDP'], taxIdRequired: true },
      insertCountry(', incoterms, tax_id_required', `, '{DDP}', true`),
    );
    await expect(
      asApp(
        'country_suspension',
        country,
        `UPDATE trade_country SET approval_id = $1, incoterms = '{DAP}' WHERE code = 'FR'`,
      ),
    ).rejects.toThrow(REFUSED);
    // Un champ absent de la demande garde sa valeur.
    await asApp(
      'country_suspension',
      country,
      `UPDATE trade_country SET approval_id = $1, revision = 2 WHERE code = 'FR'`,
    );
  });

  it.each([
    ['sales_mode', 'retail'],
    ['incoterm', 'DDP'],
  ])('refuse une règle dont %s ne figure pas dans la demande', async (column, value) => {
    const payload = {
      action: 'create_rule',
      key: 'regle',
      countryCode: 'FR',
      ruleType: 'vat',
      scope: 'global',
      priority: 100,
      salesMode: null,
      incoterm: null,
    };
    await expect(
      asApp(
        'trade_rule_change',
        payload,
        `INSERT INTO trade_rule (key, country_code, rule_type, scope, priority, approval_id, ${column})
         VALUES ('regle', 'FR', 'vat', 'global', 100, $1, '${value}')`,
      ),
    ).rejects.toThrow(REFUSED);
  });
});
