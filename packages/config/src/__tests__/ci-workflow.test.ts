import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(new URL(`../../../../.github/${path}`, import.meta.url), 'utf8');
const ci = read('workflows/ci.yml');
const sources = ci + read('actions/setup/action.yml');

describe('pipeline CI', () => {
  it('épingle chaque action distante par son SHA', () => {
    const uses = [...sources.matchAll(/uses:\s*(\S+)/g)].map((match) => match[1]!);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^\.\/|@[0-9a-f]{40}$/);
  });

  it('ne demande que la lecture, et ne déploie rien', () => {
    expect(ci.match(/permissions:/g)).toHaveLength(1);
    expect(ci).toMatch(/permissions:\r?\n {2}contents: read\r?\n/);
    expect(ci).not.toMatch(/secrets\.|environment:|docker push/);
  });
});
