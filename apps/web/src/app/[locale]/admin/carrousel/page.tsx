import { AdminGate } from '@/components/admin/gate';
import { SlidesAdminPage } from '@/components/admin/slides';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.slides', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="product:read">
      <SlidesAdminPage />
    </AdminGate>
  );
}
