import type { ReactNode } from 'react';
import { staffSession } from '@/lib/admin';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { Denied } from './denied';

/** Contrôle de page : le gabarit n'est pas revu à chaque navigation, la page oui. */
export async function AdminGate({
  params,
  permission,
  children,
}: {
  readonly params: LocaleParams['params'];
  readonly permission: string;
  readonly children: ReactNode;
}) {
  const staff = await staffSession(await localeOf(params));
  return staff?.permissions.includes(permission) ? children : <Denied />;
}
