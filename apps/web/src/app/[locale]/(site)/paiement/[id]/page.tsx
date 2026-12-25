import { SandboxPayPage } from '@/components/pages/payment';
import { pageMetadata } from '@/lib/metadata';

export const dynamicParams = true;
export const generateMetadata = pageMetadata('pay.button', { index: false });

export default async function Page({ params }: { readonly params: Promise<{ id: string }> }) {
  return <SandboxPayPage id={(await params).id} />;
}
