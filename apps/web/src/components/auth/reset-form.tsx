'use client';

import { useI18n } from '@fanours/i18n';
import { BadgeCheck, Link2Off } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { isValid, useHashToken, useRules, useSubmit } from '@/lib/forms';
import { PasswordField } from './fields';
import { AuthHeading, Done, FormError, FormSkeleton, SubmitButton } from './parts';

export function ResetForm() {
  const { t } = useI18n();
  const rules = useRules();
  const form = useSubmit();
  const [token] = useHashToken();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [done, setDone] = useState(false);

  const save = form.submit(async () => {
    const found = {
      password: rules.password(password),
      confirmation: rules.same(confirmation, password),
    };
    setErrors(found);
    if (!isValid(found)) return;
    await api('auth/password/reset', { body: { token, password } });
    setDone(true);
  });

  if (token === undefined) return <FormSkeleton />;
  if (done) {
    return (
      <Done
        icon={BadgeCheck}
        title={t('auth.reset.done.title')}
        body={t('auth.reset.done.body')}
        path="login"
        action={t('auth.signin.submit')}
      />
    );
  }
  if (token === null || form.failure === 'invalid_token') {
    return (
      <Done
        icon={Link2Off}
        title={t('auth.reset.invalid.title')}
        body={t('auth.reset.invalid.body')}
        path="forgot-password"
        action={t('auth.reset.invalid.action')}
      />
    );
  }

  return (
    <>
      <AuthHeading title={t('auth.reset.title')} />
      <form noValidate onSubmit={save} className="flex flex-col gap-3">
        <FormError message={form.error} />
        <PasswordField
          kind="new"
          value={password}
          onChange={setPassword}
          error={errors['password']}
        />
        <PasswordField
          kind="confirm"
          value={confirmation}
          onChange={setConfirmation}
          error={errors['confirmation']}
        />
        <SubmitButton pending={form.pending} pendingLabel="auth.reset.pending">
          {t('auth.reset.submit')}
        </SubmitButton>
      </form>
    </>
  );
}
