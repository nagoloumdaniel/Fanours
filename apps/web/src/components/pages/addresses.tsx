'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, ConfirmDialog, Select, SystemState, cardClass } from '@fanours/ui';
import { MapPin } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { useSession } from '@/lib/session';
import { useResource } from '@/lib/shop';
import type { SavedAddress } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import {
  AddressFields,
  AddressLines,
  addressOf,
  draftOf,
  emptyAddress,
  useAddressRules,
  type AddressDraft,
  type AddressErrors,
} from '../shop/address-form';
import { Failed, Loading } from '../shop/states';
import { PageTitle } from '../shared/page-title';
import { BackLink } from '../shared/back-link';

interface Editing {
  readonly id: string | null;
  readonly draft: AddressDraft;
  readonly kind: 'shipping' | 'billing';
  readonly isDefault: boolean;
}

const EMPTY: Editing = { id: null, draft: emptyAddress, kind: 'shipping', isDefault: false };

export function AddressesPage() {
  const { t } = useI18n();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const list = useResource<{ addresses: SavedAddress[] }>(session ? 'addresses' : null);
  const rules = useAddressRules();
  const form = useSubmit();
  const [editing, setEditing] = useState<Editing>();
  const [errors, setErrors] = useState<AddressErrors>({});
  const [removing, setRemoving] = useState<string>();

  const save = form.submit(async () => {
    if (!editing || !session) return;
    const found = rules(editing.draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await api(editing.id ? `addresses/${editing.id}` : 'addresses', {
      body: {
        ...addressOf(editing.draft),
        kind: editing.kind,
        isDefault: editing.isDefault,
      },
      csrf: session.csrfToken,
      ...(editing.id ? { method: 'PATCH' as const } : {}),
    });
    setEditing(undefined);
    list.reload();
  });

  // L'échec reste dans la fenêtre : elle affiche son message neutre.
  const remove = async () => {
    if (!removing || !session) return;
    await api(`addresses/${removing}`, { method: 'DELETE', csrf: session.csrfToken });
    setRemoving(undefined);
    list.reload();
  };

  const title = (
    <div className="flex flex-col items-start gap-2">
      <PageTitle title={t('address.title')} />
      <BackLink path="account">{t('account.back')}</BackLink>
    </div>
  );
  if (failed || list.code) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Failed code={list.code ?? 'network'} onRetry={list.code ? list.reload : retry} />
      </div>
    );
  }
  if (!list.data) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Loading />
      </div>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {title}
      <FormError message={form.error} />
      {editing ? (
        <form noValidate onSubmit={save} className="flex flex-col gap-4">
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('address.kind')}
            placeholder={t('address.kind.placeholder')}
            value={editing.kind}
            onChange={(kind) => setEditing({ ...editing, kind: kind as Editing['kind'] })}
            options={[
              { value: 'shipping', label: t('address.kind.shipping') },
              { value: 'billing', label: t('address.kind.billing') },
            ]}
          />
          <AddressFields
            legend={t(editing.id ? 'address.edit' : 'address.add')}
            value={editing.draft}
            onChange={(draft) => setEditing({ ...editing, draft })}
            errors={errors}
          />
          <Checkbox
            label={t('address.default')}
            checked={editing.isDefault}
            onChange={(isDefault) => setEditing({ ...editing, isDefault })}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={form.pending} aria-busy={form.pending || undefined}>
              {t('address.save')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(undefined)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {list.data.addresses.length === 0 ? (
            <SystemState
              variant="empty"
              headingLevel="h2"
              title={t('address.empty.title')}
              description={t('address.empty.description')}
              icon={<MapPin className="size-6" />}
            />
          ) : (
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {list.data.addresses.map((address) => (
                <li key={address.id} className={`${cardClass} flex flex-col gap-3`}>
                  <h2 className="m-0 text-base">
                    {t(`address.kind.${address.kind}`)}
                    {address.isDefault && ` · ${t('address.default.badge')}`}
                  </h2>
                  <AddressLines address={address} />
                  <div className="flex flex-wrap gap-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setErrors({});
                        setEditing({
                          id: address.id,
                          draft: draftOf(address),
                          kind: address.kind,
                          isDefault: address.isDefault,
                        });
                      }}
                    >
                      {t('address.edit')}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setRemoving(address.id)}>
                      {t('address.remove')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Button
            className="self-start"
            onClick={() => {
              setErrors({});
              setEditing(EMPTY);
            }}
          >
            {t('address.add')}
          </Button>
        </>
      )}
      <ConfirmDialog
        open={removing !== undefined}
        title={t('address.remove.title')}
        description={t('address.remove.body')}
        confirmLabel={t('address.remove')}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        processingLabel={t('common.loading')}
        errorMessage={t('toast.error.title')}
        tone="danger"
        onConfirm={remove}
        onCancel={() => setRemoving(undefined)}
      />
    </div>
  );
}
