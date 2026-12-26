import { AdminGate } from '@/components/admin/gate';
import { JournalPage } from '@/components/admin/journal';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.journal', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="audit_log:read">
      <JournalPage />
    </AdminGate>
  );
}
