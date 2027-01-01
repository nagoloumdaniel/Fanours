'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import { House, LayoutGrid, Package, ShoppingCart, UserRound, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { pathFor } from '@/lib/locale';

interface Item {
  readonly path: string;
  readonly label: MessageKey;
  readonly icon: LucideIcon;
}

const HOME: Item = { path: '', label: 'nav.home', icon: House };
const CATALOG: Item = { path: 'catalogue', label: 'nav.catalog', icon: LayoutGrid };
const CART: Item = { path: 'panier', label: 'nav.cart', icon: ShoppingCart };
const ORDERS: Item = { path: 'commandes', label: 'nav.orders', icon: Package };
const ACCOUNT: Item = { path: 'account', label: 'nav.account', icon: UserRound };

function useItem() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  return (item: Item) => {
    const href = pathFor(locale, item.path);
    // Une sous-page garde sa rubrique active. L'accueil préfixe tout : il reste exact.
    const within = item.path !== '' && pathname.startsWith(`${href}/`);
    return {
      href,
      label: t(item.label),
      'aria-current':
        pathname === href ? ('page' as const) : within ? ('true' as const) : undefined,
    };
  };
}

export function HeaderNav() {
  const { t } = useI18n();
  const link = useItem();
  return (
    <nav aria-label={t('nav.menu')} className="hidden md:block">
      <ul className="m-0 flex list-none gap-1 p-0">
        {[HOME, CATALOG, CART, ORDERS, ACCOUNT].map((item) => {
          const { label, ...props } = link(item);
          return (
            <li key={item.path}>
              <Link
                {...props}
                className="inline-flex min-h-11 items-center rounded-control px-2 text-sm lg:px-4 font-medium text-ink no-underline hover:bg-surface-secondary aria-[current]:text-primary"
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function BottomNav() {
  const { t } = useI18n();
  const link = useItem();
  return (
    <nav
      aria-label={t('nav.menu')}
      className="glass fixed inset-x-0 bottom-0 z-(--z-sticky) border-x-0 border-b-0 md:hidden"
    >
      <ul className="m-0 grid h-(--bottom-nav-height) list-none grid-cols-4 p-0">
        {[HOME, CATALOG, CART, ACCOUNT].map((item) => {
          const { label, ...props } = link(item);
          return (
            <li key={item.path} className="min-w-0">
              <Link
                {...props}
                className="flex h-full flex-col items-center justify-center gap-1 text-xs font-medium text-muted no-underline aria-[current]:text-primary"
              >
                <item.icon aria-hidden="true" className="size-5" />
                <span className="max-w-full truncate px-1">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
