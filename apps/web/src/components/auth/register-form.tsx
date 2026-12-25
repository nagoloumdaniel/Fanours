'use client';

import { useI18n } from '@fanours/i18n';
import { Input } from '@fanours/ui';
import { MailCheck, UserRound } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { isValid, useRules, useSubmit } from '@/lib/forms';
import { EmailField, PasswordField } from './fields';
import { AuthHeading, Done, FormError, SubmitButton, TextLink } from './parts';

export function RegisterForm() {
  const { locale, t } = useI18n();
  const rules = useRules();
  const form = useSubmit();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [sent, setSent] = useState(false);

  const register = form.submit(async () => {
    const found = { email: rules.email(email), password: rules.password(password) };
    setErrors(found);
    if (!isValid(found)) return;
    const displayName = name.trim();
    await api('auth/signup', {
      body: { email, password, locale, ...(displayName ? { displayName } : {}) },
    });
    setSent(true);
  });

  if (sent) {
    return (
      <Done
        icon={MailCheck}
        title={t('auth.signup.done.title')}
        body={t('auth.signup.done.body')}
        path="verify-email"
        action={t('auth.signup.done.action')}
      />
    );
  }

  return (
    <>
      <AuthHeading title={t('auth.signup.title')} />
      <form noValidate onSubmit={register} className="flex flex-col gap-3">
        <FormError message={form.error} />
        <Input
          name="displayName"
          autoComplete="name"
          maxLength={120}
          label={`${t('auth.signup.displayName')} (${t('common.optional')})`}
          placeholder={t('auth.name.placeholder')}
          iconStart={<UserRound className="size-4" />}
          value={name}
          onChange={setName}
        />
        <EmailField value={email} onChange={setEmail} error={errors['email']} />
        <PasswordField
          kind="new"
          value={password}
          onChange={setPassword}
          error={errors['password']}
        />
        <div className="text-sm text-muted">
          {t('auth.signup.consent')}
          <span className="flex flex-wrap gap-x-4">
            <TextLink path="conditions">{t('legal.terms.title')}</TextLink>
            <TextLink path="confidentialite">{t('legal.privacy.title')}</TextLink>
          </span>
        </div>
        <SubmitButton pending={form.pending} pendingLabel="auth.signup.pending">
          {t('auth.signup.submit')}
        </SubmitButton>
        <p className="m-0 flex flex-wrap items-center justify-center gap-x-2 text-sm text-muted">
          {t('auth.signup.hasAccount')}
          <TextLink path="login">{t('auth.signin.submit')}</TextLink>
        </p>
      </form>
    </>
  );
}
