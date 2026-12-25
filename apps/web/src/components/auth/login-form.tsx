'use client';

import { useI18n } from '@fanours/i18n';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type SessionState } from '@/lib/api';
import { isValid, useRules, useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { routeFor } from '@/lib/session';
import { EmailField, PasswordField } from './fields';
import { AuthHeading, FormError, SubmitButton, TextLink } from './parts';

export function LoginForm() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const rules = useRules();
  const form = useSubmit();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [expired, setExpired] = useState(false);

  useEffect(() => setExpired(new URLSearchParams(window.location.search).has('expired')), []);

  const signIn = form.submit(async () => {
    const found = { email: rules.email(email), password: rules.required(password) };
    setErrors(found);
    if (!isValid(found)) return;
    const { state } = await api<{ state: SessionState }>('auth/signin', {
      body: { email, password },
    });
    // Seule destination reprise de l'adresse : le paiement, jamais un chemin libre.
    const next = new URLSearchParams(window.location.search).get('next');
    const resume = state === 'authenticated' && next === 'checkout';
    router.push(pathFor(locale, resume ? 'checkout' : routeFor(state)));
  });

  return (
    <>
      <AuthHeading
        title={t('auth.signin.title')}
        {...(expired ? { body: t('state.sessionExpired.description') } : {})}
      />
      <form noValidate onSubmit={signIn} className="flex flex-col gap-3">
        <FormError message={form.error} />
        <EmailField value={email} onChange={setEmail} error={errors['email']} />
        <PasswordField value={password} onChange={setPassword} error={errors['password']} />
        <div className="flex flex-wrap justify-between gap-x-4">
          <TextLink path="forgot-password">{t('auth.signin.forgot')}</TextLink>
          <TextLink path="verify-email">{t('auth.signin.unverified')}</TextLink>
        </div>
        <SubmitButton pending={form.pending} pendingLabel="auth.signin.pending">
          {t('auth.signin.submit')}
        </SubmitButton>
        <p className="m-0 flex flex-wrap items-center justify-center gap-x-2 text-sm text-muted">
          {t('auth.signin.noAccount')}
          <TextLink path="register">{t('auth.signup.title')}</TextLink>
        </p>
      </form>
    </>
  );
}
