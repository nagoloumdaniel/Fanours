'use client';

import { SUPPORTED_LOCALES, useI18n, type Locale } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Textarea } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useResource } from '@/lib/shop';
import { RichText } from '../content/rich-text';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, Empty, PageTitle, Section, cardClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';

interface PageRow {
  readonly id: string;
  readonly slug: string;
  readonly status: 'draft' | 'published';
  readonly indexable: boolean;
}
interface Translation {
  readonly locale: Locale;
  readonly title: string;
  readonly body: string;
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
}
type Detail = PageRow & { readonly translations: readonly Translation[] };

export function ContentAdminPage() {
  const { t } = useI18n();
  // Changer l'adresse d'une page crée une redirection : la liste se relit.
  const [changes, setChanges] = useState(0);
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle title={t('bo.nav.content')} />
      <Pages onChange={() => setChanges((n) => n + 1)} />
      <Redirects key={changes} />
    </div>
  );
}

function Pages({ onChange }: { readonly onChange: () => void }) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const found = useResource<{ pages: PageRow[] }>('admin/content/pages');
  const [slug, setSlug] = useState('');
  const [open, setOpen] = useState<string>();
  const form = useSave();
  return (
    <Section title={t('content.pages')}>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : found.data.pages.length === 0 ? (
        <Empty />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {found.data.pages.map((page) => (
            <li key={page.id} className={cardClass}>
              <div>
                <StatusPill
                  tone={page.status === 'published' ? 'success' : 'neutral'}
                  label={t(`content.status.${page.status}`)}
                />
              </div>
              <p className="m-0 font-semibold break-all">{page.slug}</p>
              <Button
                variant="secondary"
                size="sm"
                className="self-start"
                aria-expanded={open === page.id}
                onClick={() => setOpen(open === page.id ? undefined : page.id)}
              >
                {t('content.edit', { slug: page.slug })}
              </Button>
              {open === page.id && (
                <Editor
                  id={page.id}
                  onChanged={() => {
                    found.reload();
                    onChange();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {can('content_page:create') && (
        <form
          noValidate
          aria-label={t('content.new')}
          className="flex flex-col gap-3"
          onSubmit={form.submit(async () => {
            const made = await api<{ id: string }>('admin/content/pages', {
              body: { slug: slug.trim() },
              csrf: csrfToken,
            });
            setSlug('');
            setOpen(made.id);
            found.reload();
          })}
        >
          <Input
            maxLength={80}
            label={t('content.slug')}
            placeholder={t('content.slug.placeholder')}
            value={slug}
            onChange={setSlug}
          />
          <Button type="submit" className="self-start" disabled={form.pending || !slug.trim()}>
            {t('content.create')}
          </Button>
          <Feedback error={form.error} />
        </form>
      )}
    </Section>
  );
}

function Editor({ id, onChanged }: { readonly id: string; readonly onChanged: () => void }) {
  const found = useResource<Detail>(`admin/content/pages/${id}`);
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  return (
    <Fields
      page={found.data}
      onChanged={() => {
        found.reload();
        onChanged();
      }}
    />
  );
}

const blank = (locale: Locale): Translation => ({
  locale,
  title: '',
  body: '',
  metaTitle: null,
  metaDescription: null,
});

function Fields({ page, onChanged }: { readonly page: Detail; readonly onChanged: () => void }) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const [language, setLanguage] = useState<Locale>('fr-FR');
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(
      SUPPORTED_LOCALES.map((locale) => [
        locale,
        page.translations.find((entry) => entry.locale === locale) ?? blank(locale),
      ]),
    ),
  );
  const [indexable, setIndexable] = useState(page.indexable);
  const [slug, setSlug] = useState(page.slug);
  const save = useSave();
  const publish = useSave();
  const rename = useSave();
  const current = drafts[language]!;
  const change = (values: Partial<Translation>) =>
    setDrafts({ ...drafts, [language]: { ...current, ...values } });
  const call = (step: string, body: unknown = {}) =>
    api(`admin/content/pages/${page.id}/${step}`, { body, csrf: csrfToken });

  if (!can('content_page:update')) return <RichText body={current.body} />;
  return (
    <div className="flex flex-col gap-4">
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={save.submit(async () => {
          await api(`admin/content/pages/${page.id}`, {
            method: 'PUT',
            body: {
              indexable,
              // Une langue vide n'est pas envoyée : elle reste à rédiger.
              translations: Object.values(drafts)
                .filter((entry) => entry.title.trim() && entry.body.trim())
                .map((entry) => ({
                  ...entry,
                  metaTitle: entry.metaTitle || null,
                  metaDescription: entry.metaDescription || null,
                })),
            },
            csrf: csrfToken,
          });
          onChanged();
        })}
      >
        <Select
          label={t('content.language')}
          placeholder={t('content.language')}
          emptyLabel={t('common.noOptions')}
          value={language}
          onChange={(next) => setLanguage(next as Locale)}
          options={SUPPORTED_LOCALES.map((value) => ({ value, label: value }))}
        />
        <Input
          maxLength={150}
          label={t('content.title')}
          placeholder={t('content.title.placeholder')}
          value={current.title}
          onChange={(title) => change({ title })}
        />
        <Textarea
          rows={8}
          maxLength={10000}
          label={t('content.body')}
          placeholder={t('content.body.placeholder')}
          hint={t('content.body.hint')}
          value={current.body}
          onChange={(body) => change({ body })}
        />
        <Input
          maxLength={70}
          label={t('content.metaTitle')}
          placeholder={t('content.metaTitle.placeholder')}
          value={current.metaTitle ?? ''}
          onChange={(metaTitle) => change({ metaTitle })}
        />
        <Input
          maxLength={180}
          label={t('content.metaDescription')}
          placeholder={t('content.metaDescription.placeholder')}
          value={current.metaDescription ?? ''}
          onChange={(metaDescription) => change({ metaDescription })}
        />
        <Checkbox label={t('content.indexable')} checked={indexable} onChange={setIndexable} />
        <Button type="submit" className="self-start" disabled={save.pending}>
          {t('content.save')}
        </Button>
        <Feedback error={save.error} saved={save.saved} />
      </form>
      <section aria-label={t('content.preview')} className="flex flex-col gap-3">
        <h3 className="m-0 text-base">{t('content.preview')}</h3>
        <p className="m-0 text-xl font-semibold break-words">{current.title}</p>
        <RichText body={current.body} />
      </section>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={publish.submit(async () => {
          await call(page.status === 'published' ? 'unpublish' : 'publish');
          onChanged();
        })}
      >
        <p className="m-0 text-sm text-muted">{t('content.publish.hint')}</p>
        <Button type="submit" variant="secondary" className="self-start" disabled={publish.pending}>
          {t(page.status === 'published' ? 'content.unpublish' : 'content.publish')}
        </Button>
        <Feedback error={publish.error} />
      </form>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={rename.submit(async () => {
          await call('slug', { slug: slug.trim() });
          onChanged();
        })}
      >
        <Input
          maxLength={80}
          label={t('content.slug')}
          placeholder={t('content.slug.placeholder')}
          value={slug}
          onChange={setSlug}
        />
        <Button
          type="submit"
          variant="secondary"
          className="self-start"
          disabled={rename.pending || slug.trim() === page.slug}
        >
          {t('content.rename')}
        </Button>
        <Feedback error={rename.error} />
      </form>
    </div>
  );
}

function Redirects() {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const found = useResource<{ redirects: { id: string; from: string; to: string }[] }>(
    'admin/content/redirects',
  );
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const form = useSave();
  return (
    <Section title={t('content.redirects')}>
      <p className="m-0 text-sm text-muted">{t('content.redirects.hint')}</p>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : found.data.redirects.length === 0 ? (
        <Empty />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {found.data.redirects.map((rule) => (
            <li key={rule.id} className={cardClass}>
              <p className="m-0 break-all">
                {rule.from} → {rule.to}
              </p>
              {can('content_page:delete') && (
                <div>
                  <ConfirmAction
                    label={t('content.redirect.delete', { from: rule.from })}
                    onConfirm={async () => {
                      await api(`admin/content/redirects/${rule.id}`, {
                        method: 'DELETE',
                        csrf: csrfToken,
                      });
                      found.reload();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {can('content_page:create') && (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={form.submit(async () => {
            await api('admin/content/redirects', {
              body: { from: from.trim(), to: to.trim() },
              csrf: csrfToken,
            });
            setFrom('');
            setTo('');
            found.reload();
          })}
        >
          <Input
            maxLength={200}
            label={t('content.from')}
            placeholder={t('content.from.placeholder')}
            value={from}
            onChange={setFrom}
          />
          <Input
            maxLength={200}
            label={t('content.to')}
            placeholder={t('content.to.placeholder')}
            value={to}
            onChange={setTo}
          />
          <Button type="submit" className="self-start" disabled={form.pending || !from || !to}>
            {t('content.redirect.add')}
          </Button>
          <Feedback error={form.error} />
        </form>
      )}
    </Section>
  );
}
