import { createTranslator, type Locale, type MessageKey } from '@fanours/i18n';
import { Badge } from '@fanours/ui';
import { PencilLine } from 'lucide-react';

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
  return (
    <article className="flex max-w-[68ch] flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 className="m-0 text-3xl">{t(title)}</h1>
        {intro && <p className="m-0 text-muted">{t(intro)}</p>}
        <p className="m-0 text-sm text-muted">{t('legal.draft')}</p>
      </header>
      {sections.map((section) => (
        <section key={section.title} className="flex flex-col items-start gap-2">
          <h2 className="m-0 text-lg">{t(section.title)}</h2>
          {section.body ? (
            <p className="m-0 text-muted">{t(section.body)}</p>
          ) : (
            <Badge tone="warning">
              <PencilLine aria-hidden="true" className="size-3.5 shrink-0" />
              {t('legal.todo')}
            </Badge>
          )}
        </section>
      ))}
    </article>
  );
}
