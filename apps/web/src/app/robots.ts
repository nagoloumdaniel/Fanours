import { LOCALES, SUPPORTED_LOCALES } from '@fanours/i18n';
import type { MetadataRoute } from 'next';
import { PRIVATE_SEGMENTS } from '@/lib/private-routes';
import { siteUrl } from '@/lib/seo';

export const dynamic = 'force-dynamic';

// Contrôle l'exploration, pas l'accès : chaque route privée est protégée côté serveur.
// Un seul groupe : un groupe nommé par robot annulerait ces exclusions pour lui.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/api/',
        '/*?*',
        ...SUPPORTED_LOCALES.flatMap((locale) =>
          PRIVATE_SEGMENTS.map((segment) => `/${LOCALES[locale].route}/${segment}`),
        ),
      ],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
