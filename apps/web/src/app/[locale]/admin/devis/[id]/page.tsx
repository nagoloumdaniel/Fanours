import { AdminGate } from '@/components/admin/gate';
import { QuoteAdminPage } from '@/components/admin/quotes';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.quotes', { index: false });

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; id: string }>;
}) {
  const { id } = await params;
  return (
    <AdminGate params={params} permission="order:read">
      <QuoteAdminPage id={id} />
    </AdminGate>
  );
}
