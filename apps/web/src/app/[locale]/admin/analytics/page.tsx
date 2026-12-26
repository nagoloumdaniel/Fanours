import { AnalyticsPage } from '@/components/admin/analytics';
import { AdminGate } from '@/components/admin/gate';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('kpi.nav', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="analytics:read">
      <AnalyticsPage />
    </AdminGate>
  );
}
