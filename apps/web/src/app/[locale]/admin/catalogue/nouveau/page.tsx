import { AdminGate } from '@/components/admin/gate';
import { NewProductPage } from '@/components/admin/product-editor';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.product.new', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="product:create">
      <NewProductPage />
    </AdminGate>
  );
}
