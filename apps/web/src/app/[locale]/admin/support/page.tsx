import { AdminGate } from '@/components/admin/gate';
import { SupportPage } from '@/components/admin/support';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.support', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="support_ticket:read">
      <SupportPage />
    </AdminGate>
  );
}
