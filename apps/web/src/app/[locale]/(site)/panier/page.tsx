import { CartPage } from '@/components/pages/cart';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('cart.title', { index: false });

export default function Page() {
  return <CartPage />;
}
