'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import { Button, Input, LoadError, Select, Skeleton, cardClass } from '@fanours/ui';
import { useState, type ReactNode } from 'react';
import { api, type Session } from '@/lib/api';
import { isValid, useHashToken, useRules, useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import { EmailField, PasswordField } from '../auth/fields';
import { FormError, TextLink } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { PageTitle } from '../shared/page-title';
import { BackLink } from '../shared/back-link';
import { ConfirmButton } from '../shared/confirm-button';

const WRONG = { invalid_credentials: 'account.password.wrong' } as const;

/** Cadre commun : session exigée, titre, retour au compte. */
function Member({
  title,
  children,
}: {
  readonly title: MessageKey;
  readonly children: (session: Session) => ReactNode;
}) {
  const { t } = useI18n();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  return (
    <div className="flex max-w-xl flex-col gap-8">
      <div className="flex flex-col items-start gap-2">
        <PageTitle title={t(title)} />
        <BackLink path="account">{t('account.back')}</BackLink>
      </div>
      {failed ? (
        <LoadError
          title={t('state.error.title')}
          description={t('auth.error.network')}
          retryLabel={t('common.retry')}
          onRetry={retry}
        />
      ) : session ? (
        children(session)
      ) : (
        <div role="status" aria-busy="true" className="flex flex-col gap-4">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton className="h-40" />
        </div>
      )}
    </div>
  );
}

function Block({ title, children }: { readonly title: MessageKey; readonly children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-3">
      <h2 className="m-0 text-xl">{t(title)}</h2>
      {children}
    </section>
  );
}

const Status = ({ children }: { readonly children: ReactNode }) => (
  <p role="status" className="m-0 text-sm">
    {children}
  </p>
);

export function SecurityPage() {
  return <Member title="account.security">{(session) => <Security session={session} />}</Member>;
}

function Security({ session }: { readonly session: Session }) {
  // Changer de mot de passe renouvelle la session, donc son jeton anti-CSRF.
  const [csrf, setCsrf] = useState(session.csrfToken);
  return (
    <>
      <ChangePassword csrf={csrf} onRenewed={setCsrf} />
      <ChangeEmail csrf={csrf} />
      <Sessions key={csrf} csrf={csrf} />
    </>
  );
}

function ChangePassword({
  csrf,
  onRenewed,
}: {
  readonly csrf: string;
  readonly onRenewed: (csrf: string) => void;
}) {
  const { t } = useI18n();
  const rules = useRules();
  const form = useSubmit(WRONG);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState(false);
  const errors = { current: rules.required(current), next: rules.password(next) };
  const shown = (error: string | undefined) => (checked && error ? { error } : {});
  const save = form.submit(async () => {
    const renewed = await api<{ csrfToken: string }>('auth/password/change', {
      body: { currentPassword: current, newPassword: next },
      csrf,
    });
    onRenewed(renewed.csrfToken);
    setCurrent('');
    setNext('');
    setChecked(false);
    setDone(true);
  });
  return (
    <Block title="account.password.title">
      <form
        noValidate
        aria-label={t('account.password.title')}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          setDone(false);
          if (isValid(errors)) save();
        }}
      >
        <FormError message={form.error} />
        <PasswordField value={current} onChange={setCurrent} {...shown(errors.current)} />
        <PasswordField kind="new" value={next} onChange={setNext} {...shown(errors.next)} />
        <Button type="submit" className="self-start" disabled={form.pending}>
          {t('account.password.save')}
        </Button>
        <Status>{done ? t('account.password.done') : ''}</Status>
      </form>
    </Block>
  );
}

function ChangeEmail({ csrf }: { readonly csrf: string }) {
  const { t } = useI18n();
  const rules = useRules();
  const form = useSubmit(WRONG);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState(false);
  const errors = { email: rules.email(email), password: rules.required(password) };
  const shown = (error: string | undefined) => (checked && error ? { error } : {});
  const save = form.submit(async () => {
    await api('account/email', { body: { newEmail: email, password }, csrf });
    setPassword('');
    setChecked(false);
    setSent(true);
  });
  return (
    <Block title="account.email.change">
      <form
        noValidate
        aria-label={t('account.email.change')}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          setSent(false);
          if (isValid(errors)) save();
        }}
      >
        <FormError message={form.error} />
        <EmailField value={email} onChange={setEmail} {...shown(errors.email)} />
        <PasswordField value={password} onChange={setPassword} {...shown(errors.password)} />
        <Button type="submit" className="self-start" disabled={form.pending}>
          {t('account.email.send')}
        </Button>
        <Status>{sent ? t('account.email.sent') : ''}</Status>
      </form>
    </Block>
  );
}

interface OpenSession {
  readonly id: string;
  readonly lastSeenAt: string;
  readonly userAgent: string | null;
  readonly current: boolean;
}

function Sessions({ csrf }: { readonly csrf: string }) {
  const { t } = useI18n();
  const { date } = useFormats();
  const form = useSubmit();
  const found = useResource<{ sessions: OpenSession[] }>('auth/sessions');
  const revoke = (path: string) =>
    form.submit(async () => {
      await api(path, { method: 'DELETE', csrf });
      found.reload();
    })();
  return (
    <Block title="account.sessions">
      <FormError message={form.error} />
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {found.data.sessions.map((row) => (
              <li key={row.id} className={`${cardClass} flex flex-col items-start gap-2`}>
                <p className="m-0 text-sm break-words">
                  {row.userAgent ?? t('account.sessions.unknown')}
                </p>
                <p className="m-0 text-sm text-muted">{date(row.lastSeenAt)}</p>
                {row.current ? (
                  <p className="m-0 font-semibold">{t('account.sessions.current')}</p>
                ) : (
                  <ConfirmButton
                    size="sm"
                    label={t('account.sessions.revoke')}
                    description={t('account.sessions.revoke.body')}
                    itemName={row.userAgent ?? t('account.sessions.unknown')}
                    disabled={form.pending}
                    onConfirm={() => revoke(`auth/sessions/${row.id}`)}
                  />
                )}
              </li>
            ))}
          </ul>
          {found.data.sessions.length > 1 && (
            <ConfirmButton
              className="self-start"
              label={t('account.sessions.revokeOthers')}
              description={t('account.sessions.revoke.body')}
              disabled={form.pending}
              onConfirm={() => revoke('auth/sessions')}
            />
          )}
        </>
      )}
    </Block>
  );
}

export function ConfirmEmailPage() {
  return (
    <Member title="account.email.confirm">
      {(session) => <ConfirmEmail csrf={session.csrfToken} />}
    </Member>
  );
}

function ConfirmEmail({ csrf }: { readonly csrf: string }) {
  const { locale, t } = useI18n();
  const form = useSubmit(WRONG);
  const [token] = useHashToken();
  const [password, setPassword] = useState('');
  if (token === undefined) return <Loading />;
  if (token === null) return <p role="alert">{t('error.invalid_token')}</p>;
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={form.submit(async () => {
        await api('account/email/confirm', { body: { token, password }, csrf });
        // La session est fermée : reconnexion avec la nouvelle adresse.
        window.location.assign(pathFor(locale, 'login'));
      })}
    >
      <FormError message={form.error} />
      <PasswordField value={password} onChange={setPassword} />
      <Button type="submit" className="self-start" disabled={form.pending || !password}>
        {t('account.email.confirm')}
      </Button>
    </form>
  );
}

const LANGUAGES = [
  { value: 'fr-FR', label: 'Français' },
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '中文' },
];

export function PreferencesPage() {
  return <Member title="account.preferences">{(session) => <Profile session={session} />}</Member>;
}

function Profile({ session }: { readonly session: Session }) {
  const { locale, t } = useI18n();
  const form = useSubmit();
  const [name, setName] = useState(session.user.displayName ?? '');
  const [language, setLanguage] = useState<string>(locale);
  const [saved, setSaved] = useState(false);
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={form.submit(async () => {
        setSaved(false);
        await api('account/profile', {
          method: 'PATCH',
          body: { displayName: name.trim() || null, locale: language },
          csrf: session.csrfToken,
        });
        setSaved(true);
        if (language !== locale) {
          window.location.assign(pathFor(language as typeof locale, 'account/preferences'));
        }
      })}
    >
      <FormError message={form.error} />
      <Input
        maxLength={120}
        autoComplete="name"
        label={t('account.name')}
        placeholder={t('account.name.placeholder')}
        value={name}
        onChange={setName}
      />
      <Select
        label={t('account.language')}
        placeholder={t('account.language')}
        emptyLabel={t('common.noOptions')}
        value={language}
        onChange={setLanguage}
        options={LANGUAGES}
      />
      <Button type="submit" className="self-start" disabled={form.pending}>
        {t('account.preferences.save')}
      </Button>
      <Status>{saved ? t('account.preferences.saved') : ''}</Status>
      <TextLink path="notifications">{t('account.notifications')}</TextLink>
    </form>
  );
}

export function DataPage() {
  return <Member title="account.data">{(session) => <OwnData csrf={session.csrfToken} />}</Member>;
}

function OwnData({ csrf }: { readonly csrf: string }) {
  const { t } = useI18n();
  const form = useSubmit(WRONG);
  const overview = useResource<{ deletionRequested: boolean }>('account/overview');
  const [password, setPassword] = useState('');
  const [exported, setExported] = useState(false);

  const download = form.submit(async () => {
    const data = await api<unknown>('account/export', { body: { password }, csrf });
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'fanours-data.json';
    link.click();
    URL.revokeObjectURL(url);
    setExported(true);
  });
  const remove = form.submit(async () => {
    await api('account/deletion', { body: { password }, csrf });
    overview.reload();
  });

  return (
    <>
      <FormError message={form.error} />
      <PasswordField value={password} onChange={setPassword} />
      <Block title="account.export">
        <p className="m-0 text-muted">{t('account.export.body')}</p>
        <Button
          variant="secondary"
          className="self-start"
          disabled={form.pending || !password}
          onClick={() => download()}
        >
          {t('account.export.action')}
        </Button>
        <Status>{exported ? t('account.export.done') : ''}</Status>
      </Block>
      <Block title="account.deletion">
        <p className="m-0 text-muted">{t('account.deletion.body')}</p>
        {overview.data?.deletionRequested ? (
          <Status>{t('account.deletion.requested')}</Status>
        ) : (
          <ConfirmButton
            className="self-start"
            label={t('account.deletion.action')}
            title={t('account.deletion')}
            description={t('account.deletion.body')}
            disabled={form.pending || !password || !overview.data}
            onConfirm={() => remove()}
          />
        )}
      </Block>
    </>
  );
}
