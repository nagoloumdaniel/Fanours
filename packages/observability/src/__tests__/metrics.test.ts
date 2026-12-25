import { describe, expect, it } from 'vitest';
import { createMetrics } from '../metrics.js';

describe('métriques', () => {
  it('compte par jeu de labels et remplit les buckets cumulés', () => {
    const metrics = createMetrics('http_requests');
    metrics.observe({ route: '/v1/a', status: '200' }, 0.2);
    metrics.observe({ route: '/v1/a', status: '200' }, 3);
    metrics.observe({ route: '/v1/b', status: '404' }, 0.001);
    const output = metrics.render();
    expect(output).toContain('http_requests_total{route="/v1/a",status="200"} 2');
    expect(output).toContain('http_requests_total{route="/v1/b",status="404"} 1');
    const bucket = 'http_requests_duration_seconds_bucket{route="/v1/a",status="200"';
    expect(output).toContain(`${bucket},le="0.25"} 1`);
    expect(output).toContain(`${bucket},le="+Inf"} 2`);
  });

  it('neutralise les guillemets d une valeur de label', () => {
    const metrics = createMetrics('x');
    metrics.observe({ route: 'a"\n' }, 1);
    expect(metrics.render()).toContain('x_total{route="a__"} 1');
  });
});
