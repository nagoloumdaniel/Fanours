import type { ReactNode } from 'react';
import { Denied } from '@/components/admin/denied';
import { AdminShell } from '@/components/admin/shell';
import { staffSession } from '@/lib/admin';
import { localeOf, type LocaleParams } from '@/lib/locale';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function AdminLayout({
  children,
  params,
}: LocaleParams & { readonly children: ReactNode }) {
  const staff = await staffSession(await localeOf(params));
  // Sans la coquille de l'équipe, le refus porte lui-même le repère principal.
  return staff ? (
    <AdminShell staff={staff}>{children}</AdminShell>
  ) : (
    <main id="contenu" className="container-page py-10">
      <Denied />
    </main>
  );
}
