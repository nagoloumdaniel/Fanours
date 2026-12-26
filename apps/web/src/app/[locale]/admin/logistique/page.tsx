import { AdminGate } from '@/components/admin/gate';
import { LogisticsPage } from '@/components/admin/logistics';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.logistics', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="order:read">
      <LogisticsPage />
    </AdminGate>
  );
}
