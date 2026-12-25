import { createTranslator, type MessageKey } from '@fanours/i18n';
import type { Metadata } from 'next';
import { localeOf, type LocaleParams } from './locale';

/** Titre traduit ; les pages privées sortent de l'index. */
export function pageMetadata(key: MessageKey, { index = true } = {}) {
  return async ({ params }: LocaleParams): Promise<Metadata> => {
    const t = createTranslator(await localeOf(params));
    return {
      title: `${t(key)} | ${t('app.name')}`,
      ...(index ? {} : { robots: { index: false, follow: false } }),
    };
  };
}
