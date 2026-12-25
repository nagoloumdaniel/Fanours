import { createTranslator, I18nProvider, LOCALES, SUPPORTED_LOCALES } from '@fanours/i18n';
import { THEME_SCRIPT } from '@fanours/ui';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { ThemeColor } from '@/components/layout/theme-color';
import { localeOf, type LocaleParams } from '@/lib/locale';
import '../globals.css';

export const dynamicParams = false;

export function generateStaticParams() {
  return SUPPORTED_LOCALES.map((locale) => ({ locale: LOCALES[locale].route }));
}

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const t = createTranslator(await localeOf(params));
  return { title: t('app.name'), description: t('home.subtitle') };
}

export const viewport: Viewport = { colorScheme: 'light dark' };

export default async function LocaleLayout({
  children,
  params,
}: LocaleParams & { readonly children: ReactNode }) {
  const locale = await localeOf(params);
  return (
    <html lang={locale} dir={LOCALES[locale].dir} suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="" />
        {/* Bloquant, avant le premier rendu : aucun flash de thème. */}
        <script>{THEME_SCRIPT}</script>
      </head>
      <body>
        <I18nProvider locale={locale}>{children}</I18nProvider>
        <ThemeColor />
      </body>
    </html>
  );
}
