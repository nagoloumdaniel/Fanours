import { AdminGate } from '@/components/admin/gate';
import { AlertsPage } from '@/components/admin/alerts';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.nav.alerts', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="customs_rule:read">
      <AlertsPage />
    </AdminGate>
  );
}
