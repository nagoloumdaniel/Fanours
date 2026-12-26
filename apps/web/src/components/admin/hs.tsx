'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, StatusPill } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, PageTitle, Section, cardClass, linkClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';

interface Review {
  readonly id: string;
  readonly productId: string;
  readonly hsCode: string;
  readonly sourceUrl: string;
  readonly status: 'suggested' | 'confirmed' | 'rejected';
  readonly requestedBy: string;
  readonly note: string | null;
}

export function HsPage() {
  const { t } = useI18n();
  const { can } = useStaff();
  const found = useResource<Review[]>('admin/hs-reviews');
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle title={t('bo.nav.hs')} />
      {can('customs_document:update') && <Propose onDone={found.reload} />}
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : found.data.length === 0 ? (
        <p className="m-0 text-muted">{t('bo.none')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {found.data.map((review) => (
            <ReviewCard key={review.id} review={review} onDone={found.reload} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ReviewCard({ review, onDone }: { readonly review: Review; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { can, userId, csrfToken } = useStaff();
  const [note, setNote] = useState('');
  const decide = (decision: 'confirm' | 'reject') => async () => {
    await api(`admin/hs-reviews/${review.id}/decision`, {
      body: { decision, note: note.trim() },
      csrf: csrfToken,
    });
    onDone();
  };
  const own = review.requestedBy === userId;
  return (
    <li className={cardClass}>
      <div>
        <StatusPill
          tone={review.status === 'confirmed' ? 'success' : 'warning'}
          label={t(`bo.hs.status.${review.status}`)}
        />
      </div>
      <p className="m-0 font-semibold tabular-nums">{review.hsCode}</p>
      <p className="m-0 text-sm break-all text-muted">{review.productId}</p>
      <a href={review.sourceUrl} rel="noreferrer noopener" target="_blank" className={linkClass}>
        <span className="break-all">{review.sourceUrl}</span>
      </a>
      {review.note && <p className="m-0 text-sm break-words">{review.note}</p>}
      {review.status === 'suggested' &&
        can('customs_document:approve') &&
        (own ? (
          <p className="m-0 text-sm">{t('bo.hs.own')}</p>
        ) : (
          <>
            <Input
              maxLength={1000}
              label={t('bo.hs.note')}
              placeholder={t('bo.hs.note.placeholder')}
              value={note}
              onChange={setNote}
            />
            {note.trim().length >= 3 && (
              <div className="flex flex-wrap gap-2">
                <ConfirmAction
                  variant="primary"
                  label={t('bo.hs.confirm', { code: review.hsCode })}
                  onConfirm={decide('confirm')}
                />
                <ConfirmAction
                  label={t('bo.hs.reject', { code: review.hsCode })}
                  onConfirm={decide('reject')}
                />
              </div>
            )}
          </>
        ))}
    </li>
  );
}

function Propose({ onDone }: { readonly onDone: () => void }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [productId, setProductId] = useState('');
  const [hsCode, setHsCode] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const form = useSave();
  return (
    <Section title={t('bo.hs.propose')}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={form.submit(async () => {
          await api('admin/hs-reviews', {
            body: {
              productId: productId.trim(),
              hsCode: hsCode.trim(),
              sourceUrl: sourceUrl.trim(),
            },
            csrf: csrfToken,
          });
          onDone();
        })}
      >
        <Input
          maxLength={36}
          label={t('bo.hs.product')}
          placeholder={t('bo.journal.id.placeholder')}
          value={productId}
          onChange={setProductId}
        />
        <Input
          maxLength={6}
          inputMode="numeric"
          label={t('bo.hs.code')}
          placeholder={t('bo.hs.code.placeholder')}
          value={hsCode}
          onChange={setHsCode}
        />
        <Input
          maxLength={500}
          label={t('bo.hs.source')}
          placeholder={t('bo.hs.source.placeholder')}
          value={sourceUrl}
          onChange={setSourceUrl}
        />
        <Button type="submit" className="self-start" disabled={form.pending}>
          {t('bo.hs.propose')}
        </Button>
        <Feedback error={form.error} saved={form.saved} />
      </form>
    </Section>
  );
}
