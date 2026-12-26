import { TrackingPage } from '@/components/pages/after-order';
import { pageMetadata } from '@/lib/metadata';

export const dynamicParams = true;
export const generateMetadata = pageMetadata('tracking.title', { index: false });

export default async function Page({ params }: { readonly params: Promise<{ id: string }> }) {
  return <TrackingPage id={(await params).id} />;
}
