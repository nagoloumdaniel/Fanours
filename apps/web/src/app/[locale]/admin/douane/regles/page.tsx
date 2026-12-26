import { AdminGate } from '@/components/admin/gate';
import { RulesPage } from '@/components/admin/rules';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.nav.rules', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="customs_rule:read">
      <RulesPage />
    </AdminGate>
  );
}
