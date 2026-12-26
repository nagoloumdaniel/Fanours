import { AdminGate } from '@/components/admin/gate';
import { CountriesPage } from '@/components/admin/countries';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.countries', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="country:read">
      <CountriesPage />
    </AdminGate>
  );
}
