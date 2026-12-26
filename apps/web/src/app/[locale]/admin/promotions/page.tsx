import { AdminGate } from '@/components/admin/gate';
import { PromotionsPage } from '@/components/admin/promotions';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.promotions', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="price_tier:read">
      <PromotionsPage />
    </AdminGate>
  );
}
