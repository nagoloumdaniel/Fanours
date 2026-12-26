import { describe, expect, it } from 'vitest';
import { KPI_DEFINITIONS, KPI_SERIES } from '../analytics.js';

describe('KPI_DEFINITIONS', () => {
  it('donne à chaque indicateur une clé unique, une date et une source', () => {
    expect(new Set(KPI_DEFINITIONS.map((d) => d.key)).size).toBe(KPI_DEFINITIONS.length);
    for (const definition of KPI_DEFINITIONS) {
      expect(definition.recognition, definition.key).not.toBe('');
      expect(definition.sources.length > 0, definition.key).toBe(!definition.unavailable);
    }
    for (const key of KPI_SERIES) {
      expect(
        KPI_DEFINITIONS.some((d) => d.key === key),
        key,
      ).toBe(true);
    }
  });

  it('déclare sans source la marge, la conversion, les contestations et les alertes', () => {
    expect(KPI_DEFINITIONS.filter((d) => d.unavailable).map((d) => [d.key, d.unavailable])).toEqual(
      [
        ['gross_margin', 'cost_data'],
        ['conversion_rate', 'analytics_provider'],
        ['payments_disputed', 'no_chargeback_source'],
        ['security_alerts', 'no_alert_source'],
      ],
    );
  });
});
