import { createTranslator, type Locale, type MessageKey } from '@fanours/i18n';
import { PageTitle } from '../shared/page-title';

/** `body` absent : information que seul le propriétaire peut fournir. */
export interface LegalSection {
  readonly title: MessageKey;
  readonly body?: MessageKey;
}

export function LegalPage({
  locale,
  title,
  intro,
  sections,
}: {
  readonly locale: Locale;
  readonly title: MessageKey;
  readonly intro?: MessageKey;
  readonly sections: readonly LegalSection[];
}) {
  const t = createTranslator(locale);
  // Une section sans texte n'est pas montrée au public : une seule phrase neutre le signale.
  const written = sections.flatMap(({ title: heading, body }) => (body ? [{ heading, body }] : []));
  return (
    <article className="flex max-w-[68ch] flex-col gap-8">
      <PageTitle title={t(title)}>
        {intro && <p className="m-0 text-muted">{t(intro)}</p>}
        {written.length < sections.length && (
          <p className="m-0 text-sm text-muted">{t('legal.pending')}</p>
        )}
      </PageTitle>
      {written.map(({ heading, body }) => (
        <section key={heading} className="flex flex-col gap-2">
          <h2 className="m-0 text-lg">{t(heading)}</h2>
          <p className="m-0 text-muted">{t(body)}</p>
        </section>
      ))}
    </article>
  );
}
