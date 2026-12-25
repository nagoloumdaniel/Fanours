import { OrderPage } from '@/components/pages/orders';
import { pageMetadata } from '@/lib/metadata';

export const dynamicParams = true;
export const generateMetadata = pageMetadata('order.title', { index: false });

export default async function Page({ params }: { readonly params: Promise<{ id: string }> }) {
  return <OrderPage id={(await params).id} />;
}
