import { AftersalesPage } from '@/components/pages/after-order';
import { pageMetadata } from '@/lib/metadata';

export const dynamicParams = true;
export const generateMetadata = pageMetadata('aftersales.title', { index: false });

export default async function Page({ params }: { readonly params: Promise<{ id: string }> }) {
  return <AftersalesPage id={(await params).id} />;
}
