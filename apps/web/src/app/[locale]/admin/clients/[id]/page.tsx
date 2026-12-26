import { AdminGate } from '@/components/admin/gate';
import { AccountPage } from '@/components/admin/account';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.nav.accounts', { index: false });

interface Props {
  readonly params: Promise<{ locale: string; id: string }>;
}

export default async function Page({ params }: Props) {
  return (
    <AdminGate params={params} permission="business_account:update">
      <AccountPage id={(await params).id} />
    </AdminGate>
  );
}
