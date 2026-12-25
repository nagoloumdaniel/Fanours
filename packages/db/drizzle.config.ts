import type { Config } from 'drizzle-kit';

// `generate` produit un diff informatif dans ./drizzle. Seuls migrations/*.sql
// sont appliqués, par scripts/migrate.ts. Jamais de `push`.
export default {
  schema: './src/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env['DATABASE_MIGRATION_URL'] ?? '' },
  strict: true,
  verbose: true,
} satisfies Config;
