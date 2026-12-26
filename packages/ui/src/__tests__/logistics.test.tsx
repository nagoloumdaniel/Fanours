import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CostEstimatePanel } from '../components/CostEstimatePanel.js';
import { QuoteRevisionDiff } from '../components/QuoteRevisionDiff.js';
import { TrackingTimeline } from '../components/TrackingTimeline.js';

describe('CostEstimatePanel', () => {
  it('dit le niveau de certitude en toutes lettres', () => {
    render(
      <CostEstimatePanel
        certainty="estimated"
        certaintyLabel="Estimation"
        summary="Sur devis"
        total={{ label: 'Total', value: '12,00 €' }}
      />,
    );
    expect(screen.getByText('Estimation')).toBeTruthy();
    expect(screen.getByText('12,00 €')).toBeTruthy();
  });
});

describe('QuoteRevisionDiff', () => {
  const side = (revisionNo: number, unitAmountMinor: number) => ({
    revisionNo,
    totalMinor: unitAmountMinor * 10,
    lines: [{ variantId: 'a', name: 'Tasse', quantity: 10, unitAmountMinor }],
  });
  const labels = { title: 'Changements', total: 'Total', absent: 'Absente', unchanged: 'Rien' };

  it('montre l’avant et l’après des lignes et du total', () => {
    render(
      <QuoteRevisionDiff
        previous={side(1, 200)}
        current={side(2, 150)}
        formatMoney={String}
        labels={labels}
      />,
    );
    expect(screen.getByText('10 × 200')).toBeTruthy();
    expect(screen.getByText('10 × 150')).toBeTruthy();
    expect(screen.getByText('1500')).toBeTruthy();
  });

  it('le dit quand rien ne change', () => {
    render(
      <QuoteRevisionDiff
        previous={side(1, 200)}
        current={side(2, 200)}
        formatMoney={String}
        labels={labels}
      />,
    );
    expect(screen.getByText('Rien')).toBeTruthy();
  });
});

describe('TrackingTimeline', () => {
  it('place le fait le plus récent en tête et le désigne', () => {
    render(
      <TrackingTimeline
        label="Suivi"
        entries={[
          { label: 'Étiquette', at: 'lundi', location: null },
          { label: 'En transit', at: 'mardi', location: 'Douala' },
        ]}
      />,
    );
    const [first] = within(screen.getByRole('list', { name: 'Suivi' })).getAllByRole('listitem');
    expect(first!.textContent).toContain('En transit');
    expect(first!.getAttribute('aria-current')).toBe('step');
  });
});
