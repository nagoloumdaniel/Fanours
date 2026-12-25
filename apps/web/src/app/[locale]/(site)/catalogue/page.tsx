import { Suspense } from 'react';
import { CatalogPage } from '@/components/pages/catalog';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('catalog.title', { path: 'catalogue' });

export default function Page() {
  return (
    <Suspense>
      <CatalogPage />
    </Suspense>
  );
}
