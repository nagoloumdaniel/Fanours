import { AdminGate } from '@/components/admin/gate';
import { ProductEditorPage } from '@/components/admin/product-editor';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.products', { index: false });

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; id: string }>;
}) {
  const { id } = await params;
  return (
    <AdminGate params={params} permission="product:read">
      <ProductEditorPage id={encodeURIComponent(id)} />
    </AdminGate>
  );
}
