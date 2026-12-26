import { safeHref } from '@fanours/domain';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RichText } from '../components/content/rich-text';

describe('texte éditorial', () => {
  it('rend le balisage saisi comme du texte et ne garde que les liens sûrs', () => {
    const html = renderToStaticMarkup(
      <RichText
        body={
          '<script>alert(1)</script>\n\n[a](javascript:alert) [b](//evil.test) [c](/fr/contact)'
        }
      />,
    );
    expect(html).not.toContain('<script>');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/fr/contact"');
  });

  it.each(['javascript:x', 'data:text/html,x', '//evil.test', '/\\evil.test', 'http://x.test'])(
    'refuse le lien %s',
    (href) => {
      expect(safeHref(href)).toBeNull();
    },
  );
});
