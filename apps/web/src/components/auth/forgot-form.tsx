'use client';

import { useI18n } from '@fanours/i18n';
import { MailCheck } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useRules, useSubmit } from '@/lib/forms';
import { EmailField } from './fields';
import { AuthHeading, Done, FormError, SubmitButton, TextLink } from './parts';

export function ForgotForm() {
  const { t } = useI18n();
  const rules = useRules();
  const form = useSubmit();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);

  const send = form.submit(async () => {
    const found = rules.email(email);
    setError(found);
    if (found) return;
    await api('auth/password/forgot', { body: { email } });
    setSent(true);
  });

  if (sent) {
    return (
      <Done
        icon={MailCheck}
        title={t('auth.signup.done.title')}
        body={t('auth.forgot.done.body')}
        path="login"
        action={t('auth.backToSignin')}
      />
    );
  }

  return (
    <>
      <AuthHeading title={t('auth.forgot.title')} body={t('auth.forgot.body')} />
      <form noValidate onSubmit={send} className="flex flex-col gap-3">
        <FormError message={form.error} />
        <EmailField value={email} onChange={setEmail} error={error} />
        <SubmitButton pending={form.pending} pendingLabel="auth.forgot.pending">
          {t('auth.forgot.submit')}
        </SubmitButton>
        <div className="flex justify-center">
          <TextLink path="login">{t('auth.backToSignin')}</TextLink>
        </div>
      </form>
    </>
  );
}
