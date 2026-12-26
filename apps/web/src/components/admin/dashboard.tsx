'use client';

import { useI18n } from '@fanours/i18n';
import { KpiCard } from '@fanours/ui';
import { Building2, ShoppingBag, TriangleAlert, Truck, Warehouse } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { pathFor } from '@/lib/locale';
import { useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { PageTitle } from './common';
import { useStaff } from './context';
import type { AccountRow, Alert, BoardRow } from './types';

const TO_PREPARE = ['paid', 'awaiting_review', 'confirmed', 'processing'];

export function DashboardPage() {
  const { t } = useI18n();
  const { can } = useStaff();
  const shipments = can('order:read');
  const alerts = can('customs_rule:read');
  const accounts = can('business_account:read');
  const stock = can('stock:read');

  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('admin.nav.dashboard')} />
      {!shipments && !alerts && !accounts && !stock && (
        <p className="m-0 text-muted">{t('admin.dashboard.none')}</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shipments && (
          <Count<{ orders: BoardRow[] }>
            resource="admin/shipments"
            href="admin/expeditions"
            label={t('admin.dashboard.toShip')}
            icon={<Truck className="size-5" />}
            count={(data) => data.orders.filter((row) => TO_PREPARE.includes(row.status)).length}
          />
        )}
        {shipments && (
          <Count<{ orders: unknown[]; next: string | null }>
            resource="admin/orders?status=paid&limit=100"
            href="admin/commandes"
            label={t('bo.dashboard.orders')}
            icon={<ShoppingBag className="size-5" />}
            count={(data) => data.orders.length}
          />
        )}
        {stock && (
          <Count<{ items: unknown[] }>
            resource="admin/stock/levels?low=true&limit=100"
            href="admin/stock"
            label={t('bo.dashboard.lowStock')}
            icon={<Warehouse className="size-5" />}
            count={(data) => data.items.length}
          />
        )}
        {alerts && (
          <Count<Alert[]>
            resource="admin/compliance/alerts"
            href="admin/douane/alertes"
            label={t('admin.dashboard.alerts')}
            icon={<TriangleAlert className="size-5" />}
            count={(data) => data.length}
          />
        )}
        {accounts && (
          <Count<{ accounts: AccountRow[] }>
            resource="admin/business-accounts"
            href="admin/clients"
            label={t('admin.dashboard.accounts')}
            icon={<Building2 className="size-5" />}
            count={(data) => data.accounts.filter((row) => row.status === 'pending').length}
          />
        )}
      </div>
    </div>
  );
}

function Count<T>({
  resource,
  href,
  label,
  icon,
  count,
}: {
  readonly resource: string;
  readonly href: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly count: (data: T) => number;
}) {
  const { locale } = useI18n();
  const found = useResource<T>(resource);
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  return (
    <Link href={pathFor(locale, href)} className="text-ink no-underline">
      <KpiCard
        label={label}
        icon={icon}
        loading={!found.data}
        value={found.data ? String(count(found.data)) : ''}
      />
    </Link>
  );
}
