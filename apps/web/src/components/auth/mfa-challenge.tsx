'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, LoadError } from '@fanours/ui';
import { KeyRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useRules, useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { CodeField } from './fields';
import { AuthHeading, FormError, FormSkeleton, SubmitButton, TextLink } from './parts';

/** Second facteur de la connexion : code de l'application ou code de récupération. */
export function MfaChallenge() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const rules = useRules();
  const form = useSubmit({ invalid_token: 'mfa.error.code' });
  const { session, failed, retry } = useSession((found) => found.state === 'mfa_required');
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();

  const verify = form.submit(async () => {
    const found = recovery ? rules.required(code.trim()) : rules.code(code);
    setError(found);
    if (found || !session) return;
    try {
      await api(recovery ? 'mfa/recover' : 'mfa/challenge', {
        body: { code: code.trim() },
        csrf: session.csrfToken,
      });
    } catch (failure) {
      setCode('');
      throw failure;
    }
    router.push(pathFor(locale, 'account'));
  });

  if (failed) {
    return (
      <LoadError
        title={t('state.error.title')}
        description={t('auth.error.network')}
        retryLabel={t('common.retry')}
        onRetry={retry}
      />
    );
  }
  if (!session) return <FormSkeleton />;

  return (
    <>
      <AuthHeading
        title={t(recovery ? 'mfa.recovery.title' : 'mfa.title')}
        body={t(recovery ? 'mfa.recovery.body' : 'mfa.instruction')}
      />
      <form noValidate onSubmit={verify} className="flex flex-col gap-3">
        <FormError message={form.error} />
        {recovery ? (
          <Input
            name="recovery"
            autoComplete="off"
            maxLength={20}
            label={t('mfa.recovery.label')}
            placeholder="XXXXX-XXXXX"
            iconStart={<KeyRound className="size-4" />}
            value={code}
            onChange={setCode}
            {...(error ? { error } : {})}
          />
        ) : (
          <CodeField
            label={t('mfa.code.label')}
            value={code}
            onChange={setCode}
            error={error}
            autoFocus
          />
        )}
        <SubmitButton pending={form.pending} pendingLabel="mfa.pending">
          {t(recovery ? 'mfa.recovery.submit' : 'mfa.submit')}
        </SubmitButton>
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setRecovery(!recovery);
              setCode('');
              setError(undefined);
              form.reset();
            }}
          >
            {t(recovery ? 'mfa.recovery.back' : 'mfa.recovery.title')}
          </Button>
          <TextLink path="login">{t('auth.backToSignin')}</TextLink>
        </div>
      </form>
    </>
  );
}
