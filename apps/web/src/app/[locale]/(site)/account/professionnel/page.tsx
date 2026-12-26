import { BusinessPage } from '@/components/pages/business';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('business.title', { index: false });

export default function Page() {
  return <BusinessPage />;
}
