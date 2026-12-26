'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Table } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { ConfirmAction, Empty, PageTitle } from './common';
import { useStaff } from './context';
import { Feedback, ImageField, useSave } from './form';
import { Section } from './order-detail';
import { categoryName, LANGUAGES, type CategoryRow, type Language } from './product-editor';

export function CategoriesAdminPage() {
  const { locale, t } = useI18n();
  const { can } = useStaff();
  const found = useResource<CategoryRow[]>('admin/categories');
  // `null` : formulaire fermé ; `'new'` : création.
  const [editing, setEditing] = useState<string | null>(null);
  const rows = found.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.categories')}>
        {can('product:create') && (
          <div>
            <Button variant="primary" onClick={() => setEditing('new')}>
              {t('bo.category.new')}
            </Button>
          </div>
        )}
      </PageTitle>
      {editing !== null && (
        <CategoryForm
          key={editing}
          rows={rows}
          category={rows.find((row) => row.id === editing)}
          onClose={() => setEditing(null)}
          onSaved={found.reload}
        />
      )}
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.categories')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'name',
              header: t('bo.product.name'),
              render: (row) => <span className="break-words">{categoryName(row, locale)}</span>,
            },
            {
              key: 'parent',
              header: t('bo.category.parent'),
              render: (row) => {
                const parent = rows.find((other) => other.id === row.parentId);
                return parent ? categoryName(parent, locale) : t('bo.category.root');
              },
            },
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

function CategoryForm({
  rows,
  category,
  onClose,
  onSaved,
}: {
  readonly rows: readonly CategoryRow[];
  readonly category: CategoryRow | undefined;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const { locale, t } = useI18n();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const [parentId, setParentId] = useState(category?.parentId ?? '');
  const [position, setPosition] = useState(String(category?.position ?? 0));
  const [isActive, setActive] = useState(category?.isActive ?? true);
  const [imageKey, setImageKey] = useState(category?.imageKey ?? null);
  const [texts, setTexts] = useState(
    () =>
      Object.fromEntries(
        LANGUAGES.map(({ value }) => {
          const saved = category?.translations.find((row) => row.locale === value);
          return [value, { name: saved?.name ?? '', slug: saved?.slug ?? '' }];
        }),
      ) as Record<Language, { name: string; slug: string }>,
  );
  const set = (language: Language, key: 'name' | 'slug') => (value: string) =>
    setTexts((current) => ({ ...current, [language]: { ...current[language], [key]: value } }));

  const save = form.submit(async () => {
    const translations = Object.fromEntries(
      Object.entries(texts).filter(([, value]) => value.name && value.slug),
    );
    await api(category ? `admin/categories/${category.id}` : 'admin/categories', {
      ...(category ? { method: 'PATCH' as const } : {}),
      body: {
        parentId: parentId || null,
        position: Number(position),
        isActive,
        imageKey,
        translations,
      },
      csrf: csrfToken,
    });
    onSaved();
    if (!category) onClose();
  });

  return (
    <Section title={t(category ? 'bo.category.edit' : 'bo.category.new')}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {LANGUAGES.map(({ value, label }) => (
          <fieldset key={value} lang={value} className="m-0 grid gap-3 border-0 p-0 sm:grid-cols-2">
            <Input
              label={`${t('bo.product.name')} (${label})`}
              placeholder={t('bo.product.namePlaceholder')}
              value={texts[value].name}
              onChange={set(value, 'name')}
              maxLength={120}
            />
            <Input
              label={`${t('bo.product.slug')} (${label})`}
              placeholder={t('bo.product.slugPlaceholder')}
              value={texts[value].slug}
              onChange={set(value, 'slug')}
              maxLength={120}
            />
          </fieldset>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.category.parent')}
            placeholder={t('bo.category.root')}
            value={parentId}
            onChange={setParentId}
            options={[
              { value: '', label: t('bo.category.root') },
              ...rows
                .filter((row) => row.parentId === null && row.id !== category?.id)
                .map((row) => ({ value: row.id, label: categoryName(row, locale) })),
            ]}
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
          id="category-active"
          label={t('bo.category.visible')}
          checked={isActive}
          onChange={setActive}
        />
        <ImageField value={imageKey} onChange={setImageKey} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={form.pending}>
            {t('bo.category.save')}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('bo.close')}
          </Button>
          {category && can('product:delete') && (
            <ConfirmAction
              label={t('bo.category.delete')}
              onConfirm={async () => {
                await api(`admin/categories/${category.id}`, {
                  method: 'DELETE',
                  csrf: csrfToken,
                });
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
