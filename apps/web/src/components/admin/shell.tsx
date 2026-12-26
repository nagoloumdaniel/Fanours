'use client';

import { useI18n } from '@fanours/i18n';
import { Badge, Button, IconButton } from '@fanours/ui';
import { LayoutDashboard, LogOut, Menu, ShieldCheck, Store, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { Staff } from '@/lib/admin';
import { api } from '@/lib/api';
import { pathFor } from '@/lib/locale';
import { Brand } from '../layout/brand';
import { Preferences } from '../layout/preferences';
import { StaffProvider, useStaff } from './context';
import { ADMIN_SECTIONS } from './sections';

const linkClass =
  'flex min-h-11 items-center gap-3 rounded-control px-4 text-sm font-medium text-ink no-underline hover:bg-surface-secondary aria-[current]:bg-surface-secondary aria-[current]:text-primary';

function Navigation() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const { can, csrfToken } = useStaff();
  const current = (path: string, exact = false) => {
    const href = pathFor(locale, path);
    return pathname === href || (!exact && pathname.startsWith(`${href}/`))
      ? ('page' as const)
      : undefined;
  };
  const signOut = async () => {
    await api('auth/signout', { body: {}, csrf: csrfToken }).catch(() => undefined);
    // Rechargement complet : rien de l'espace d'équipe ne reste en mémoire.
    window.location.assign(pathFor(locale, 'login'));
  };
  const items = [
    { path: 'admin', label: 'admin.nav.dashboard' as const, icon: LayoutDashboard },
    ...ADMIN_SECTIONS.filter((section) => can(section.permission)),
  ];

  return (
    <nav aria-label={t('admin.nav')} className="flex flex-1 flex-col gap-1">
      {items.map((item) => (
        <Link
          key={item.path}
          href={pathFor(locale, item.path)}
          aria-current={current(item.path, item.path === 'admin')}
          className={linkClass}
        >
          <item.icon aria-hidden="true" className="size-4 shrink-0" />
          {t(item.label)}
        </Link>
      ))}
      <div className="mt-auto flex flex-col gap-1 border-t border-line pt-3">
        <Link href={pathFor(locale)} className={linkClass}>
          <Store aria-hidden="true" className="size-4 shrink-0" />
          {t('admin.nav.shop')}
        </Link>
        <Button
          variant="ghost"
          iconStart={<LogOut className="size-4" />}
          onClick={() => void signOut()}
        >
          {t('auth.signout')}
        </Button>
      </div>
    </nav>
  );
}

function Frame({ children }: { readonly children: ReactNode }) {
  const { t } = useI18n();
  const { email } = useStaff();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      <a href="#contenu" className="skip-link">
        {t('nav.skipToContent')}
      </a>
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-4 overflow-y-auto border-e border-line bg-surface p-4 lg:flex">
        <div className="flex items-center gap-2">
          <Brand />
          <Badge>{t('admin.badge')}</Badge>
        </div>
        <Navigation />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-line bg-surface">
          <div className="flex min-h-(--header-height) flex-wrap items-center gap-2 px-4">
            <div className="flex items-center gap-2 lg:hidden">
              <IconButton
                label={t('admin.nav.menu')}
                icon={open ? <X className="size-5" /> : <Menu className="size-5" />}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              />
              <Badge>{t('admin.badge')}</Badge>
            </div>
            <div className="ms-auto flex flex-wrap items-center justify-end gap-3">
              <span className="hidden text-sm break-all text-muted md:inline">{email}</span>
              <Badge tone="success" className="max-sm:hidden">
                <ShieldCheck aria-hidden="true" className="size-3.5" />
                {t('admin.mfa.on')}
              </Badge>
              <Preferences />
            </div>
          </div>
          {open && (
            <div className="flex border-t border-line p-4 lg:hidden">
              <Navigation />
            </div>
          )}
        </header>
        <main id="contenu" className="min-w-0 flex-1 px-4 py-8 md:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

export function AdminShell({
  staff,
  children,
}: {
  readonly staff: Staff;
  readonly children: ReactNode;
}) {
  return (
    <StaffProvider staff={staff}>
      <Frame>{children}</Frame>
    </StaffProvider>
  );
}
