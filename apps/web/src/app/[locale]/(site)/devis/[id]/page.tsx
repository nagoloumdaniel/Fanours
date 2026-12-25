import { QuotePage } from '@/components/pages/quote';
import { pageMetadata } from '@/lib/metadata';

export const dynamicParams = true;
export const generateMetadata = pageMetadata('quote.page.title', { index: false });

export default async function Page({ params }: { readonly params: Promise<{ id: string }> }) {
  return <QuotePage id={(await params).id} />;
}
