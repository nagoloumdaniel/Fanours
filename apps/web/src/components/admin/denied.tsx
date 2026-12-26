'use client';

import { useI18n } from '@fanours/i18n';
import { ShieldAlert } from 'lucide-react';
import { pathFor } from '@/lib/locale';
import { LinkState } from '../pages/link-state';

export function Denied() {
  const { locale, t } = useI18n();
  return (
    <main id="contenu" className="container-page py-10">
      <LinkState
        variant="forbidden"
        title={t('admin.denied.title')}
        description={t('admin.denied.description')}
        icon={<ShieldAlert className="size-6" />}
        href={pathFor(locale)}
        label={t('admin.nav.shop')}
      />
    </main>
  );
}
