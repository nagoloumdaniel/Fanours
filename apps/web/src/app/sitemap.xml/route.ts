import { sitemapIndex } from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

export const GET = () =>
  new Response(sitemapIndex(), {
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
