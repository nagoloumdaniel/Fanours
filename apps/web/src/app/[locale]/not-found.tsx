'use client';

import { useI18n } from '@fanours/i18n';
import { Compass } from 'lucide-react';
import { SiteShell } from '@/components/layout/site-shell';
import { LinkState } from '@/components/pages/link-state';
import { pathFor } from '@/lib/locale';

export default function NotFound() {
  const { locale, t } = useI18n();
  return (
    <SiteShell>
      <LinkState
        variant="empty"
        title={t('error.404.title')}
        description={t('error.404.description')}
        icon={<Compass className="size-6" />}
        href={pathFor(locale)}
        label={t('error.404.action')}
      />
    </SiteShell>
  );
}
