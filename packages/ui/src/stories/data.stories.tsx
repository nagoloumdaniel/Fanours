import type { Meta, StoryObj } from '@storybook/react-vite';
import { PackageSearch, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  Carousel,
  CategoryCard,
  KpiCard,
  Pagination,
  ProductCard,
  Skeleton,
  StatusPill,
  SystemState,
  Table,
  Tabs,
} from '../index.js';

const meta: Meta = { title: 'Données' };
export default meta;

const card = (name: string, unavailable = false) => (
  <ProductCard
    key={name}
    href="#produit"
    name={name}
    priceLabel="2,40 €"
    priceUnit="par unité"
    secondaryPriceLabel="1,95 € dès 500 unités"
    stock={
      unavailable
        ? { tone: 'error', label: 'Rupture de stock' }
        : { tone: 'success', label: 'En stock' }
    }
    details={[
      { label: 'Minimum', value: '100' },
      { label: 'Préparation', value: '5 à 7 jours' },
    ]}
    badge={<Badge tone="accent">Exemple</Badge>}
    unavailable={unavailable}
    action={{ label: 'Ajouter', onAction: () => undefined }}
  />
);

export const Cartes: StoryObj = {
  render: () => (
    <div className="flex flex-col gap-6">
      <div className="grid-products">
        {card('Produit d’exemple au nom volontairement très long pour vérifier la coupure')}
        {card('Produit d’exemple', true)}
      </div>
      <div className="grid-categories">
        <CategoryCard
          href="#categorie"
          name="Catégorie d’exemple"
          description="Texte de démonstration sur deux lignes au maximum."
          ctaLabel="Voir les produits"
        />
      </div>
    </div>
  ),
};

export const Carrousel: StoryObj = {
  render: () => (
    <Carousel
      label="Produits d’exemple"
      previousLabel="Produits précédents"
      nextLabel="Produits suivants"
      slideLabel={(index, total) => `${String(index)} sur ${String(total)}`}
      slideClassName="basis-3/4 sm:basis-2/5 lg:basis-1/4"
    >
      {[1, 2, 3, 4, 5].map((n) => card(`Exemple ${String(n)}`))}
    </Carousel>
  ),
};

interface Row {
  readonly sku: string;
  readonly stock: number;
  readonly active: boolean;
}

const ROWS: ReadonlyArray<Row> = [
  { sku: 'EX-001', stock: 1200, active: true },
  { sku: 'EX-002', stock: 0, active: false },
];

function TableDemo() {
  const [direction, setDirection] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(5);
  const columns = [
    { key: 'sku', header: 'Référence', sortable: true, render: (row: Row) => row.sku },
    {
      key: 'status',
      header: 'État',
      render: (row: Row) => (
        <StatusPill
          tone={row.active ? 'success' : 'neutral'}
          label={row.active ? 'Actif' : 'Inactif'}
        />
      ),
    },
    { key: 'stock', header: 'Stock', align: 'end' as const, render: (row: Row) => row.stock },
  ];
  const common = { columns, getRowKey: (row: Row) => row.sku };
  return (
    <div className="flex flex-col gap-4">
      <Table
        {...common}
        caption="Stock (données d’exemple)"
        rows={direction === 'asc' ? ROWS : [...ROWS].reverse()}
        sort={{ key: 'sku', direction }}
        onSort={() => setDirection(direction === 'asc' ? 'desc' : 'asc')}
      />
      <Pagination
        label="Pages du stock"
        previousLabel="Page précédente"
        nextLabel="Page suivante"
        pageLabel={(n) => `Page ${String(n)}`}
        page={page}
        pageCount={12}
        onPageChange={setPage}
      />
      <Table {...common} caption="Chargement" rows={[]} loading />
      <Table
        {...common}
        caption="Aucune ligne"
        rows={[]}
        empty={
          <SystemState
            variant="empty"
            title="Aucun article"
            description="Ajoutez un article pour suivre son stock."
            icon={<PackageSearch className="size-6" />}
            actionLabel="Ajouter un article"
            onAction={() => undefined}
          />
        }
      />
    </div>
  );
}

export const Tableau: StoryObj = { render: () => <TableDemo /> };

function TabsDemo() {
  const [active, setActive] = useState('details');
  return (
    <Tabs
      label="Fiche produit"
      tabs={[
        { id: 'details', label: 'Détails' },
        { id: 'tiers', label: 'Paliers' },
        { id: 'customs', label: 'Douane' },
      ]}
      activeId={active}
      onChange={setActive}
    >
      Contenu de l’onglet « {active} ».
    </Tabs>
  );
}

export const Onglets: StoryObj = { render: () => <TabsDemo /> };

export const Indicateurs: StoryObj = {
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {(['neutral', 'success', 'warning', 'error', 'info', 'accent'] as const).map((tone) => (
          <StatusPill key={tone} tone={tone} label={`État ${tone}`} />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard
          label="Commandes"
          value="128"
          icon={<ReceiptText className="size-5" />}
          trend={{ direction: 'up', label: '+12 %' }}
          hint="Données d’exemple"
        />
        <KpiCard
          label="Panier moyen"
          value="412,00 €"
          icon={<ReceiptText className="size-5" />}
          trend={{ direction: 'flat', label: '0 %' }}
        />
        <KpiCard label="Stock bas" value="" icon={<PackageSearch className="size-5" />} loading />
      </div>
      <Skeleton className="h-24" />
    </div>
  ),
};
