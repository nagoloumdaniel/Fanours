import { AdminGate } from '@/components/admin/gate';
import { CustomerPage } from '@/components/admin/customers';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.customers', { index: false });

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; id: string }>;
}) {
  const { id } = await params;
  return (
    <AdminGate params={params} permission="business_account:read">
      <CustomerPage id={id} />
    </AdminGate>
  );
}
