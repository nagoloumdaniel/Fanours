import { AdminGate } from '@/components/admin/gate';
import { QuotesAdminPage } from '@/components/admin/quotes';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.quotes', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="order:read">
      <QuotesAdminPage />
    </AdminGate>
  );
}
