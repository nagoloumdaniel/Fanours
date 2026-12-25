'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, LoadError } from '@fanours/ui';
import { Check, Copy, Download, KeyRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useState } from 'react';
import { api, type Session } from '@/lib/api';
import { isValid, useRules, useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { CodeField, PasswordField } from './fields';
import { AuthHeading, FormError, FormSkeleton, SubmitButton, TextLink } from './parts';

interface Key {
  readonly secret: string;
  readonly qr: string;
}

type Step =
  | { readonly name: 'password' }
  | ({ readonly name: 'scan' } & Key)
  | ({ readonly name: 'confirm' } & Key)
  | { readonly name: 'codes'; readonly codes: readonly string[] };

const needsEnrollment = (session: Session) =>
  session.state === 'mfa_enrollment_required' ||
  (session.state === 'authenticated' && !session.user.mfaEnabled);

/** Copie avec confirmation annoncée aux lecteurs d'écran. */
function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <Button
      variant="secondary"
      iconStart={<Icon className="size-4" />}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
    >
      <span aria-live="polite">{copied ? done : label}</span>
    </Button>
  );
}

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function MfaSetup() {
  const { locale, t, formatDate } = useI18n();
  const router = useRouter();
  const rules = useRules();
  const [step, setStep] = useState<Step>({ name: 'password' });
  const form = useSubmit(
    step.name === 'password'
      ? { invalid_credentials: 'auth.error.password', invalid_token: 'mfa.setup.token.error' }
      : { invalid_token: 'mfa.error.code' },
  );
  const { session, failed, retry } = useSession(needsEnrollment);
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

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
  const roleAccount = session.roles.length > 0;

  const start = form.submit(async () => {
    const found = {
      password: rules.required(password),
      ...(roleAccount ? { token: rules.required(token.trim()) } : {}),
    };
    setErrors(found);
    if (!isValid(found)) return;
    const enrollment = await api<{ secret: string; otpauthUrl: string }>('mfa/enroll', {
      body: { password, ...(roleAccount ? { enrollmentToken: token.trim() } : {}) },
      csrf: session.csrfToken,
    });
    // Généré dans le navigateur : la clé ne part vers aucun service tiers.
    const svg = await QRCode.toString(enrollment.otpauthUrl, { type: 'svg', margin: 2 });
    setPassword('');
    setStep({
      name: 'scan',
      secret: enrollment.secret,
      qr: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    });
  });

  if (step.name === 'password') {
    return (
      <>
        <AuthHeading title={t('mfa.setup.title')} body={t('mfa.setup.passwordBody')} />
        <form noValidate onSubmit={start} className="flex flex-col gap-3">
          <FormError message={form.error} />
          <PasswordField value={password} onChange={setPassword} error={errors['password']} />
          {roleAccount && (
            <Input
              name="enrollmentToken"
              autoComplete="off"
              maxLength={100}
              label={t('mfa.setup.token')}
              placeholder={t('mfa.setup.token.placeholder')}
              hint={t('mfa.setup.token.hint')}
              iconStart={<KeyRound className="size-4" />}
              value={token}
              onChange={setToken}
              {...(errors['token'] ? { error: errors['token'] } : {})}
            />
          )}
          <SubmitButton pending={form.pending} pendingLabel="mfa.pending">
            {t('mfa.setup.start')}
          </SubmitButton>
          {!roleAccount && (
            <div className="flex justify-center">
              <TextLink path="account">{t('common.cancel')}</TextLink>
            </div>
          )}
        </form>
      </>
    );
  }

  if (step.name === 'scan') {
    return (
      <>
        <AuthHeading title={t('mfa.setup.scan.title')} body={t('mfa.setup.scan.body')} />
        <div className="flex flex-col items-center gap-3">
          {/* Image locale en data: : next/image n'apporterait rien. */}
          <img
            src={step.qr}
            alt={t('mfa.setup.qr.alt')}
            width={176}
            height={176}
            className="size-44 rounded-md"
          />
          <p className="m-0 text-center text-sm">
            <span className="block text-muted">{t('mfa.setup.key')}</span>
            <code data-testid="totp-secret" className="font-mono font-semibold break-all">
              {step.secret}
            </code>
          </p>
          <CopyButton text={step.secret} label={t('mfa.setup.copy')} done={t('mfa.setup.copied')} />
          <Button fullWidth onClick={() => setStep({ ...step, name: 'confirm' })}>
            {t('mfa.setup.next')}
          </Button>
        </div>
      </>
    );
  }

  if (step.name === 'confirm') {
    const confirm = form.submit(async () => {
      const found = { code: rules.code(code) };
      setErrors(found);
      if (!isValid(found)) return;
      try {
        const { recoveryCodes } = await api<{ recoveryCodes: string[] }>('mfa/enroll/confirm', {
          body: { code },
          csrf: session.csrfToken,
        });
        setStep({ name: 'codes', codes: recoveryCodes });
      } catch (failure) {
        setCode('');
        throw failure;
      }
    });
    return (
      <>
        <AuthHeading title={t('mfa.setup.title')} body={t('mfa.instruction')} />
        <form noValidate onSubmit={confirm} className="flex flex-col gap-3">
          <FormError message={form.error} />
          <CodeField
            label={t('mfa.code.label')}
            value={code}
            onChange={setCode}
            error={errors['code']}
            autoFocus
          />
          <SubmitButton pending={form.pending} pendingLabel="mfa.pending">
            {t('mfa.setup.confirm.submit')}
          </SubmitButton>
          <div className="flex justify-center">
            <Button variant="link" size="sm" onClick={() => setStep({ ...step, name: 'scan' })}>
              {t('common.previous')}
            </Button>
          </div>
        </form>
      </>
    );
  }

  const list = step.codes.join('\n');
  const file = `${t('mfa.setup.codes.fileHeader', { date: formatDate(new Date()) })}\n\n${list}\n`;
  return (
    <>
      <AuthHeading title={t('mfa.setup.codes.title')} body={t('mfa.setup.codes.body')} />
      <div className="flex flex-col gap-3">
        <ul
          dir="ltr"
          className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-surface-secondary p-4 font-mono text-sm"
        >
          {step.codes.map((recoveryCode) => (
            <li key={recoveryCode} className="text-center">
              {recoveryCode}
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
          <Button
            variant="secondary"
            iconStart={<Download className="size-4" />}
            onClick={() => download('fanours-recovery-codes.txt', file)}
          >
            {t('mfa.setup.codes.download')}
          </Button>
          <CopyButton
            text={list}
            label={t('mfa.setup.codes.copy')}
            done={t('mfa.setup.codes.copied')}
          />
        </div>
        <Button fullWidth onClick={() => router.push(pathFor(locale, 'account'))}>
          {t('mfa.setup.codes.done')}
        </Button>
      </div>
    </>
  );
}
