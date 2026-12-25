// Budgets p95 des lectures publiques : `node ops/performance/check.mjs [url de l'API]`.
// Local seulement, API démarrée. Les volumes restent sous les limites de débit (par minute).
import { readFile } from 'node:fs/promises';

const base = process.argv[2] ?? 'http://127.0.0.1:4000';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) {
  throw new Error('Mesure locale seulement.');
}
const budgets = JSON.parse(await readFile(new URL('./thresholds.json', import.meta.url), 'utf8'));

for (const [name, budget] of Object.entries(budgets)) {
  const times = [];
  let failures = 0;
  let left = budget.requests;
  const worker = async () => {
    while (left > 0) {
      left -= 1;
      const started = performance.now();
      const response = await fetch(base + budget.path);
      await response.arrayBuffer();
      times.push(performance.now() - started);
      if (!response.ok) failures += 1;
    }
  };
  await Promise.all(Array.from({ length: budget.concurrency }, worker));
  times.sort((a, b) => a - b);
  const p95 = Math.round(times[Math.ceil(times.length * 0.95) - 1]);
  const rate = failures / times.length;
  const ok = p95 <= budget.p95_ms && rate <= budget.error_rate;
  if (!ok) process.exitCode = 1;
  console.log(
    `${ok ? 'ok ' : 'KO '} ${name} : p95 ${p95} ms (budget ${budget.p95_ms}), erreurs ${(rate * 100).toFixed(1)} %`,
  );
}
