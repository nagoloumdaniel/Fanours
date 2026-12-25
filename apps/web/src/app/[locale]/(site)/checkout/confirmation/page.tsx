import { Suspense } from 'react';
import { ConfirmationPage } from '@/components/pages/confirmation';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('confirmation.order.title', { index: false });

export default function Page() {
  return (
    <Suspense>
      <ConfirmationPage />
    </Suspense>
  );
}
