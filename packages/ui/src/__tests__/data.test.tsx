import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CategoryCard, ProductCard } from '../components/Card.js';
import { Carousel } from '../components/Carousel.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { Pagination, pageItems } from '../components/Pagination.js';
import { KpiCard, StatusPill } from '../components/Status.js';
import { LoadError, SYSTEM_STATE_VARIANTS, SystemState } from '../components/SystemState.js';
import { Table } from '../components/Table.js';
import { Tabs } from '../components/Tabs.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { expectNoViolations } from './axe.js';

describe('Pagination', () => {
  it('réduit les pages éloignées en points de suspension', () => {
    expect(pageItems(1, 3)).toEqual([1, 2, 3]);
    expect(pageItems(1, 10)).toEqual([1, 2, 'gap', 10]);
    expect(pageItems(5, 10)).toEqual([1, 'gap', 4, 5, 6, 'gap', 10]);
    expect(pageItems(4, 10)).toEqual([1, 2, 3, 4, 5, 'gap', 10]);
  });

  it('marque la page courante et disparaît quand il y a une seule page', async () => {
    const onPageChange = vi.fn();
    const labels = {
      label: 'Pages',
      previousLabel: 'Page précédente',
      nextLabel: 'Page suivante',
      pageLabel: (page: number) => `Page ${page}`,
    };
    const { rerender, container } = render(
      <Pagination {...labels} page={1} pageCount={10} onPageChange={onPageChange} />,
    );
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Page précédente' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
    await expectNoViolations();
    rerender(<Pagination {...labels} page={1} pageCount={1} onPageChange={onPageChange} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Table', () => {
  const columns = [
    { key: 'sku', header: 'Référence', sortable: true, render: (r: { sku: string }) => r.sku },
    { key: 'qty', header: 'Stock', align: 'end' as const, render: () => 12 },
  ];

  it('trie par bouton et expose aria-sort', async () => {
    const onSort = vi.fn();
    render(
      <Table
        caption="Stock"
        columns={columns}
        rows={[{ sku: 'FN-1' }]}
        getRowKey={(row) => row.sku}
        sort={{ key: 'sku', direction: 'asc' }}
        onSort={onSort}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Référence' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Référence' }));
    expect(onSort).toHaveBeenCalledWith('sku');
    await expectNoViolations();
  });

  it('affiche des lignes squelettes puis l’état vide', () => {
    const props = { caption: 'Stock', columns, getRowKey: (row: { sku: string }) => row.sku };
    const { rerender, container } = render(<Table {...props} rows={[]} loading />);
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
    rerender(<Table {...props} rows={[]} empty={<p>Aucun article</p>} />);
    expect(screen.getByText('Aucun article')).toBeInTheDocument();
  });
});

describe('Tabs', () => {
  it('se parcourt avec les flèches', async () => {
    function Demo() {
      const [active, setActive] = useState('a');
      return (
        <Tabs
          label="Fiche"
          tabs={[
            { id: 'a', label: 'Détails' },
            { id: 'b', label: 'Paliers' },
          ]}
          activeId={active}
          onChange={setActive}
        >
          contenu {active}
        </Tabs>
      );
    }
    render(<Demo />);
    screen.getByRole('tab', { name: 'Détails' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Paliers' })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('contenu b');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Détails' })).toHaveFocus();
    await expectNoViolations();
  });
});

describe('cartes', () => {
  it('n’imbrique pas le bouton dans le lien et bloque l’achat en rupture', async () => {
    const onAction = vi.fn();
    const { rerender } = render(
      <ProductCard
        href="/p/1"
        name="Sérum"
        priceLabel="2,40 €"
        stock={{ tone: 'success', label: 'En stock' }}
        action={{ label: 'Ajouter au panier', onAction }}
      />,
    );
    const link = screen.getByRole('link', { name: 'Sérum' });
    expect(within(link).queryByRole('button')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter au panier' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    await expectNoViolations();
    rerender(
      <ProductCard
        href="/p/1"
        name="Sérum"
        priceLabel="2,40 €"
        stock={{ tone: 'error', label: 'Rupture de stock' }}
        unavailable
        action={{ label: 'Ajouter au panier', onAction }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Ajouter au panier' })).toBeDisabled();
  });

  it('remplace une image cassée et rend la carte catégorie', () => {
    const { container } = render(
      <CategoryCard href="/c" name="Soins" imageUrl="/absent.jpg" ctaLabel="Voir les soins" />,
    );
    const image = container.querySelector('img')!;
    act(() => void image.dispatchEvent(new Event('error')));
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'Soins' })).toHaveAttribute('href', '/c');
  });
});

describe('états', () => {
  it('couvre les 12 états obligatoires avec action et référence', async () => {
    expect(new Set(SYSTEM_STATE_VARIANTS).size).toBe(12);
    const onAction = vi.fn();
    const { container } = render(
      <SystemState
        variant="error"
        title="Paiement refusé"
        actionLabel="Réessayer"
        onAction={onAction}
        reference="7F3K2Q"
        referenceLabel="Référence"
        icon={<svg />}
      />,
    );
    expect(container.querySelector('[data-state="error"]')).not.toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Paiement refusé');
    expect(screen.getByText('7F3K2Q')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(onAction).toHaveBeenCalled();
    await expectNoViolations();
  });

  it('LoadError relance le chargement', async () => {
    const onRetry = vi.fn();
    render(<LoadError title="Chargement impossible" retryLabel="Réessayer" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('ErrorBoundary cache le détail, le signale et permet de réessayer', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onError = vi.fn();
    let broken = true;
    function Fragile() {
      if (broken) throw new Error('SELECT secret FROM users');
      return <p>revenu</p>;
    }
    render(
      <ErrorBoundary title="Une erreur est survenue" retryLabel="Réessayer" onError={onError}>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Une erreur est survenue');
    expect(document.body.textContent).not.toContain('secret');
    expect(onError).toHaveBeenCalled();
    broken = false;
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(screen.getByText('revenu')).toBeInTheDocument();
    silence.mockRestore();
  });

  it('StatusPill et KpiCard disent l’état en texte', async () => {
    const { container } = render(
      <>
        <StatusPill tone="success" label="Active" />
        <KpiCard
          label="Commandes"
          value="128"
          icon={<svg />}
          trend={{ direction: 'down', label: '-4 % sur 30 jours' }}
        />
      </>,
    );
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('-4 % sur 30 jours')).toBeInTheDocument();
    await expectNoViolations(container);
  });
});

describe('Carousel et thème', () => {
  it('nomme la région, les diapositives et les flèches', async () => {
    render(
      <Carousel
        label="Nouveautés"
        previousLabel="Précédent"
        nextLabel="Suivant"
        slideLabel={(index, total) => `${index} sur ${total}`}
      >
        <p>a</p>
        <p>b</p>
      </Carousel>,
    );
    expect(screen.getByRole('region', { name: 'Nouveautés' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '2 sur 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled();
    await expectNoViolations();
  });

  it('ThemeToggle parcourt clair, sombre, auto et mémorise le choix', async () => {
    document.documentElement.removeAttribute('data-theme');
    render(<ThemeToggle labels={{ light: 'Clair', dark: 'Sombre', auto: 'Automatique' }} />);
    const button = screen.getByRole('button', { name: 'Automatique' });
    await userEvent.click(button);
    expect(button).toHaveAccessibleName('Clair');
    await userEvent.click(button);
    expect(button).toHaveAccessibleName('Sombre');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('fanours.theme')).toBe('dark');
    await userEvent.click(button);
    expect(localStorage.getItem('fanours.theme')).toBe('auto');
  });
});
