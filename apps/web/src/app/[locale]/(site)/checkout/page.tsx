import { CheckoutPage } from '@/components/pages/checkout';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('checkout.title', { index: false });

export default function Page() {
  return <CheckoutPage />;
}
