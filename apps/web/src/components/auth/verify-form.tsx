'use client';

import { useI18n } from '@fanours/i18n';
import { Button } from '@fanours/ui';
import { BadgeCheck } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { isValid, useHashToken, useRules, useSubmit } from '@/lib/forms';
import { CodeField, EmailField, PasswordField } from './fields';
import { AuthHeading, Done, FormError, FormSkeleton, SubmitButton, TextLink } from './parts';

/** Par le lien reçu (jeton) ou par le code ; le mot de passe est toujours exigé. */
export function VerifyForm() {
  const { t } = useI18n();
  const rules = useRules();
  const form = useSubmit({ invalid_credentials: 'auth.error.password' });
  const [token, setToken] = useHashToken();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [result, setResult] = useState<'verified' | 'resent'>();

  const verify = form.submit(async () => {
    const found = {
      ...(token ? {} : { email: rules.email(email), code: rules.code(code) }),
      password: rules.required(password),
    };
    setErrors(found);
    if (!isValid(found)) return;
    await api('auth/verify-email', {
      body: token ? { token, password } : { email, code, password },
    });
    setResult('verified');
  });

  const resend = form.submit(async () => {
    const found = { email: rules.email(email) };
    setErrors(found);
    if (!isValid(found)) return;
    await api('auth/verify-email/resend', { body: { email } });
    setResult('resent');
  });

  if (token === undefined) return <FormSkeleton />;
  if (result === 'verified') {
    return (
      <Done
        icon={BadgeCheck}
        title={t('auth.verify.done.title')}
        body={t('auth.verify.done.body')}
        path="login"
        action={t('auth.signin.submit')}
      />
    );
  }

  return (
    <>
      <AuthHeading
        title={t('auth.verify.title')}
        body={t(token ? 'auth.verify.tokenBody' : 'auth.verify.codeBody')}
      />
      <form noValidate onSubmit={verify} className="flex flex-col gap-3">
        <FormError message={form.error} />
        {result === 'resent' && (
          <p role="status" className="m-0 rounded-md bg-info-bg px-3 py-2 text-sm text-info">
            {t('auth.verify.resent')}
          </p>
        )}
        {!token && (
          <>
            <EmailField value={email} onChange={setEmail} error={errors['email']} />
            <CodeField
              label={t('auth.verify.code')}
              value={code}
              onChange={setCode}
              error={errors['code']}
            />
          </>
        )}
        <PasswordField value={password} onChange={setPassword} error={errors['password']} />
        <SubmitButton pending={form.pending} pendingLabel="auth.verify.pending">
          {t('auth.verify.submit')}
        </SubmitButton>
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          {token ? (
            // Lien périmé : le code et le renvoi restent possibles.
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                form.reset();
                setToken(null);
              }}
            >
              {t('auth.verify.code')}
            </Button>
          ) : (
            <Button variant="link" size="sm" onClick={() => resend()}>
              {t('auth.verify.resend')}
            </Button>
          )}
          <TextLink path="login">{t('auth.backToSignin')}</TextLink>
        </div>
      </form>
    </>
  );
}
