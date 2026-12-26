import { AdminGate } from '@/components/admin/gate';
import { CategoriesAdminPage } from '@/components/admin/categories';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.categories', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="product:read">
      <CategoriesAdminPage />
    </AdminGate>
  );
}
