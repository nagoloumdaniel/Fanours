import { ContentAdminPage } from '@/components/admin/content';
import { AdminGate } from '@/components/admin/gate';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.content', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="content_page:read">
      <ContentAdminPage />
    </AdminGate>
  );
}
