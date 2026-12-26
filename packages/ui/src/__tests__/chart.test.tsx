import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TrendChart } from '../components/TrendChart.js';

const days = ['2026-01-01', '2026-01-02', '2026-01-03'];
const format = (v: number) => `${v} €`;
const chart = (series: Parameters<typeof TrendChart>[0]['series'], unavailable?: string) => (
  <TrendChart
    caption="Montants"
    days={days}
    dayLabel="Jour"
    series={series}
    format={format}
    {...(unavailable ? { unavailable } : {})}
  />
);
const serie = (key: string, points: (number | null)[]) => ({ key, label: key, points });

describe('TrendChart', () => {
  it('distingue les séries par leur marqueur, et trois au plus', () => {
    const { container } = render(chart(['a', 'b', 'c', 'd'].map((key) => serie(key, [1, 2, 3]))));
    const paths = [...container.querySelectorAll('path[data-series]')];
    expect(paths.map((p) => p.getAttribute('stroke'))).toEqual(
      [1, 2, 3].map((n) => `var(--color-chart-${n})`),
    );
    const plot = screen.getByTestId('trend-chart-plot');
    for (const shape of ['circle', 'square', 'triangle']) {
      expect(plot.querySelectorAll(`[data-marker="${shape}"]`)).toHaveLength(3);
    }
  });

  it('interrompt la courbe sur une valeur absente, et donne le même tableau', () => {
    const { container } = render(chart([serie('a', [1, null, 3])]));
    const d = container.querySelector('path[data-series="a"]')!.getAttribute('d')!;
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d).not.toContain('L');
    expect(screen.getByRole('table')).toHaveTextContent('—');
  });

  it('dit pourquoi rien n’est tracé au lieu de dessiner un zéro', () => {
    render(chart([], 'Indisponible : aucune donnée'));
    expect(screen.getByText('Indisponible : aucune donnée')).toBeInTheDocument();
    expect(screen.queryByTestId('trend-chart-plot')).not.toBeInTheDocument();
  });
});
