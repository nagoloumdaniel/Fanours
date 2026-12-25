import { sitemapFile } from '@/lib/sitemap';

export async function GET(_request: Request, context: { params: Promise<{ name: string }> }) {
  const xml = await sitemapFile((await context.params).name);
  if (xml === null) return new Response(null, { status: 404 });
  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
