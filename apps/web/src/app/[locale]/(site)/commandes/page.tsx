import { OrdersPage } from '@/components/pages/orders';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('orders.title', { index: false });

export default function Page() {
  return <OrdersPage />;
}
