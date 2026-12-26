'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, StatusPill, Table } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { ConfirmAction, Empty, PageTitle } from './common';
import { useStaff } from './context';
import { Feedback, ImageField, useSave } from './form';
import { Section } from './order-detail';
import { LANGUAGES, type Language } from './product-editor';

interface SlideRow {
  readonly id: string;
  readonly imageKey: string;
  readonly linkPath: string;
  readonly position: number;
  readonly isActive: boolean;
  readonly translations: readonly { locale: Language; title: string; ctaLabel: string }[];
}

const titleOf = (row: SlideRow, locale: string) =>
  (row.translations.find((t) => t.locale === locale) ?? row.translations[0])?.title ?? row.linkPath;

export function SlidesAdminPage() {
  const { locale, t } = useI18n();
  const { can } = useStaff();
  const found = useResource<SlideRow[]>('admin/slides');
  const [editing, setEditing] = useState<string | null>(null);
  const rows = found.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.slides')}>
        {can('product:update') && (
          <div>
            <Button variant="primary" onClick={() => setEditing('new')}>
              {t('bo.slide.new')}
            </Button>
          </div>
        )}
      </PageTitle>
      {editing !== null && (
        <SlideForm
          key={editing}
          slide={rows.find((row) => row.id === editing)}
          onClose={() => setEditing(null)}
          onSaved={found.reload}
        />
      )}
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.slides')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'title',
              header: t('bo.slide.title'),
              render: (row) => <span className="break-words">{titleOf(row, locale)}</span>,
            },
            { key: 'position', header: t('bo.category.position'), render: (row) => row.position },
            {
              key: 'status',
              header: t('admin.column.status'),
              render: (row) => (
                <StatusPill
                  tone={row.isActive ? 'success' : 'neutral'}
                  label={t(row.isActive ? 'bo.product.active' : 'bo.product.inactive')}
                />
              ),
            },
            {
              key: 'actions',
              header: t('bo.orders.actions'),
              render: (row) =>
                can('product:update') && (
                  <Button variant="secondary" size="sm" onClick={() => setEditing(row.id)}>
                    {t('bo.edit')}
                  </Button>
                ),
            },
          ]}
        />
      )}
    </div>
  );
}

function SlideForm({
  slide,
  onClose,
  onSaved,
}: {
  readonly slide: SlideRow | undefined;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSave();
  const [linkPath, setLinkPath] = useState(slide?.linkPath ?? '/catalogue');
  const [position, setPosition] = useState(String(slide?.position ?? 0));
  const [isActive, setActive] = useState(slide?.isActive ?? true);
  const [imageKey, setImageKey] = useState(slide?.imageKey ?? null);
  const [texts, setTexts] = useState(
    () =>
      Object.fromEntries(
        LANGUAGES.map(({ value }) => {
          const saved = slide?.translations.find((row) => row.locale === value);
          return [value, { title: saved?.title ?? '', ctaLabel: saved?.ctaLabel ?? '' }];
        }),
      ) as Record<Language, { title: string; ctaLabel: string }>,
  );
  const set = (language: Language, key: 'title' | 'ctaLabel') => (value: string) =>
    setTexts((current) => ({ ...current, [language]: { ...current[language], [key]: value } }));

  const save = form.submit(async () => {
    const translations = Object.fromEntries(
      Object.entries(texts).filter(([, value]) => value.title && value.ctaLabel),
    );
    await api(slide ? `admin/slides/${slide.id}` : 'admin/slides', {
      ...(slide ? { method: 'PATCH' as const } : {}),
      body: {
        linkPath,
        position: Number(position),
        isActive,
        ...(imageKey ? { imageKey } : {}),
        translations,
      },
      csrf: csrfToken,
    });
    onSaved();
    if (!slide) onClose();
  });

  return (
    <Section title={t(slide ? 'bo.slide.edit' : 'bo.slide.new')}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {LANGUAGES.map(({ value, label }) => (
          <fieldset key={value} lang={value} className="m-0 grid gap-3 border-0 p-0 sm:grid-cols-2">
            <Input
              label={`${t('bo.slide.title')} (${label})`}
              placeholder={t('bo.slide.titlePlaceholder')}
              value={texts[value].title}
              onChange={set(value, 'title')}
              maxLength={100}
            />
            <Input
              label={`${t('bo.slide.cta')} (${label})`}
              placeholder={t('bo.slide.ctaPlaceholder')}
              value={texts[value].ctaLabel}
              onChange={set(value, 'ctaLabel')}
              maxLength={40}
            />
          </fieldset>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label={t('bo.slide.link')}
            placeholder="/catalogue"
            value={linkPath}
            onChange={setLinkPath}
          />
          <Input
            label={t('bo.category.position')}
            placeholder="0"
            inputMode="numeric"
            value={position}
            onChange={setPosition}
          />
        </div>
        <Checkbox
          id="slide-active"
          label={t('bo.category.visible')}
          checked={isActive}
          onChange={setActive}
        />
        <ImageField value={imageKey} onChange={setImageKey} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={form.pending} disabled={!imageKey}>
            {t('bo.slide.save')}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('bo.close')}
          </Button>
          {slide && (
            <ConfirmAction
              label={t('bo.slide.delete')}
              onConfirm={async () => {
                await api(`admin/slides/${slide.id}`, { method: 'DELETE', csrf: csrfToken });
                onClose();
                onSaved();
              }}
            />
          )}
        </div>
        <Feedback error={form.error} saved={form.saved} />
      </form>
    </Section>
  );
}
