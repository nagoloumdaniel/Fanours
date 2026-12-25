import { createTranslator, I18nProvider, LOCALES, SUPPORTED_LOCALES } from '@fanours/i18n';
import { THEME_SCRIPT } from '@fanours/ui';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { ThemeColor } from '@/components/layout/theme-color';
import { RegisterServiceWorker } from '@/components/pwa/register-service-worker';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { OG_IMAGE, siteUrl } from '@/lib/seo';
import '../globals.css';

export const dynamicParams = false;

export function generateStaticParams() {
  return SUPPORTED_LOCALES.map((locale) => ({ locale: LOCALES[locale].route }));
}

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const t = createTranslator(await localeOf(params));
  return {
    metadataBase: new URL(siteUrl()),
    title: t('app.name'),
    description: t('home.subtitle'),
    manifest: '/manifest.webmanifest',
    icons: { apple: '/icons/apple-touch-icon.png' },
    openGraph: { siteName: t('app.name'), images: [OG_IMAGE] },
  };
}

export const viewport: Viewport = { colorScheme: 'light dark' };

export default async function LocaleLayout({
  children,
  params,
}: LocaleParams & { readonly children: ReactNode }) {
  const locale = await localeOf(params);
  // Lire la requête rend toutes les pages dynamiques : un nonce ne s'écrit pas au build.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang={locale} dir={LOCALES[locale].dir} suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="" />
        {/* Bloquant, avant le premier rendu : aucun flash de thème. */}
        <script nonce={nonce} suppressHydrationWarning>
          {THEME_SCRIPT}
        </script>
      </head>
      <body>
        <I18nProvider locale={locale}>{children}</I18nProvider>
        <ThemeColor />
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
