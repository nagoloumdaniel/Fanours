import { createTranslator, type Locale, type MessageKey } from '@fanours/i18n';
import { Lock } from 'lucide-react';
import { pathFor } from '@/lib/locale';
import { LinkState } from './link-state';

export function UnavailablePage({
  locale,
  title,
}: {
  readonly locale: Locale;
  readonly title: MessageKey;
}) {
  const t = createTranslator(locale);
  return (
    <LinkState
      variant="unavailable"
      title={t(title)}
      description={t('phase.unavailable')}
      icon={<Lock className="size-6" />}
      href={pathFor(locale, 'catalogue')}
      label={t('phase.unavailable.action')}
    />
  );
}
