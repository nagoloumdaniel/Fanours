import { AdminGate } from '@/components/admin/gate';
import { HsPage } from '@/components/admin/hs';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.hs', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="customs_document:read">
      <HsPage />
    </AdminGate>
  );
}
