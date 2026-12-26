import { AdminGate } from '@/components/admin/gate';
import { FinancePage } from '@/components/admin/finance';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.finance', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="export_financial:read">
      <FinancePage />
    </AdminGate>
  );
}
