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
  return staff ? <AdminShell staff={staff}>{children}</AdminShell> : <Denied />;
}
