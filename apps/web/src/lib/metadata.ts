import { createTranslator, type MessageKey } from '@fanours/i18n';
import type { Metadata } from 'next';
import { localeOf, type LocaleParams } from './locale';
import { alternatesOf, OG_IMAGE } from './seo';

interface Options {
  /** `false` : page privée, hors de l'index. */
  readonly index?: boolean;
  /** Chemin après la langue : donne la canonique et les liens entre langues. */
  readonly path?: string;
}

/** Titre traduit ; canonique et partage pour les pages publiques. */
export function pageMetadata(key: MessageKey, { index = true, path }: Options = {}) {
  return async ({ params }: LocaleParams): Promise<Metadata> => {
    const locale = await localeOf(params);
    const t = createTranslator(locale);
    const title = key === 'app.name' ? t(key) : `${t(key)} | ${t('app.name')}`;
    if (!index) return { title, robots: { index: false, follow: false } };
    if (path === undefined) return { title };
    const alternates = alternatesOf(locale, path);
    return {
      title,
      alternates,
      openGraph: {
        type: 'website',
        siteName: t('app.name'),
        locale: locale.replace('-', '_'),
        url: alternates.canonical,
        title,
        images: [OG_IMAGE],
      },
    };
  };
}
