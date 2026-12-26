'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Select, StatusPill } from '@fanours/ui';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type { Notice, Preference } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';

interface Inbox {
  readonly unread: number;
  readonly notifications: readonly Notice[];
}

export function NotificationsPage() {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const form = useSubmit();
  const [filter, setFilter] = useState('all');
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const inbox = useResource<Inbox>(session ? `notifications?filter=${filter}` : null);
  const preferences = useResource<{ preferences: Preference[] }>(
    session ? 'notification-preferences' : null,
  );
  const code = inbox.code ?? preferences.code;
  const title = <h1 className="m-0 text-3xl">{t('notifications.title')}</h1>;

  if (failed || code) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Failed
          code={code ?? 'network'}
          onRetry={() => {
            retry();
            inbox.reload();
            preferences.reload();
          }}
        />
      </div>
    );
  }
  if (!session || !inbox.data || !preferences.data) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Loading />
      </div>
    );
  }

  const csrf = session.csrfToken;
  const markRead = (path: string) =>
    form.submit(async () => {
      await api(path, { body: {}, csrf });
      inbox.reload();
    })();
  const choose = (preference: Preference, enabled: boolean) =>
    form.submit(async () => {
      const { type, channel } = preference;
      await api('notification-preferences', {
        method: 'PUT',
        body: { type, channel, enabled },
        csrf,
      });
      preferences.reload();
    })();

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div className="flex flex-col gap-2">
        {title}
        <p role="status" className="m-0 text-sm text-muted">
          {t('notifications.count', { count: inbox.data.unread })}
        </p>
      </div>
      <FormError message={form.error} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full sm:w-64">
          <Select
            label={t('notifications.filter')}
            placeholder={t('notifications.filter')}
            emptyLabel={t('common.noOptions')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('notifications.filter.all') },
              { value: 'unread', label: t('notifications.filter.unread') },
            ]}
          />
        </div>
        {inbox.data.unread > 0 && (
          <Button
            variant="secondary"
            onClick={() => markRead('notifications/read-all')}
            disabled={form.pending}
          >
            {t('notifications.readAll')}
          </Button>
        )}
      </div>
      {inbox.data.notifications.length === 0 ? (
        <LinkState
          variant="empty"
          headingLevel="h2"
          title={t('notifications.empty.title')}
          description={t('notifications.empty.description')}
          icon={<Bell className="size-6" />}
          href={pathFor(locale, 'commandes')}
          label={t('orders.title')}
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {inbox.data.notifications.map((notice) => (
            <li
              key={notice.id}
              className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="m-0 text-base">{t(`notifications.type.${notice.type}`)}</h2>
                {!notice.read && <StatusPill tone="info" label={t('notifications.unread')} />}
              </div>
              {notice.reference && (
                <p className="m-0 text-sm break-words">
                  {notice.reference}
                  {notice.amountMinor !== null && notice.currency && (
                    <span className="tabular-nums">
                      {' '}
                      · {money(notice.amountMinor, notice.currency)}
                    </span>
                  )}
                </p>
              )}
              <p className="m-0 text-sm text-muted">{date(notice.createdAt)}</p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href={pathFor(locale, notice.path)}
                  className="inline-flex min-h-11 items-center text-sm text-ink underline"
                >
                  {t('notifications.open')}
                </Link>
                {!notice.read && (
                  <Button
                    variant="secondary"
                    onClick={() => markRead(`notifications/${notice.id}/read`)}
                    disabled={form.pending}
                  >
                    {t('notifications.read')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <section aria-labelledby="preferences-title" className="flex flex-col gap-2">
        <h2 id="preferences-title" className="m-0 text-xl">
          {t('notifications.preferences')}
        </h2>
        <p className="m-0 text-sm text-muted">{t('notifications.preferences.hint')}</p>
        {preferences.data.preferences.map((preference) => (
          <Checkbox
            key={`${preference.type}:${preference.channel}`}
            label={t(`notifications.channel.${preference.channel}`, {
              type: t(`notifications.type.${preference.type}`),
            })}
            checked={preference.enabled}
            disabled={form.pending}
            onChange={(enabled) => choose(preference, enabled)}
          />
        ))}
      </section>
    </div>
  );
}
