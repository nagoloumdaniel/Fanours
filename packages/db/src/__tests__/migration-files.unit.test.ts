import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const directory = new URL('../../migrations/', import.meta.url);
const files = readdirSync(fileURLToPath(directory));

describe('fichiers de migration', () => {
  it.each(files)('%s borne ses verrous et ne detruit rien', (file) => {
    const sql = readFileSync(new URL(file, directory), 'utf8').replace(/--.*$/gm, '');
    expect(sql).toMatch(/SET lock_timeout/);
    expect(sql).toMatch(/SET statement_timeout/);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|^\s*(TRUNCATE|DELETE\s+FROM)/im);
  });
});
