import { AdminGate } from '@/components/admin/gate';
import { ImportPage } from '@/components/admin/import';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.catalog.import', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="product:create">
      <ImportPage />
    </AdminGate>
  );
}
