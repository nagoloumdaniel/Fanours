import { AdminGate } from '@/components/admin/gate';
import { OrderDetailPage } from '@/components/admin/order-detail';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.orders', { index: false });

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; id: string }>;
}) {
  const { id } = await params;
  return (
    <AdminGate params={params} permission="order:read">
      <OrderDetailPage id={encodeURIComponent(id)} />
    </AdminGate>
  );
}
