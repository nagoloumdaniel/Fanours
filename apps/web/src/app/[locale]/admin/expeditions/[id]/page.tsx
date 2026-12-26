import { AdminGate } from '@/components/admin/gate';
import { ShipmentPage } from '@/components/admin/shipment';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.nav.shipments', { index: false });

interface Props {
  readonly params: Promise<{ locale: string; id: string }>;
}

export default async function Page({ params }: Props) {
  return (
    <AdminGate params={params} permission="order:read">
      <ShipmentPage id={(await params).id} />
    </AdminGate>
  );
}
