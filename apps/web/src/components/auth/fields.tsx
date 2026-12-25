'use client';

import { useI18n } from '@fanours/i18n';
import { Input, OtpInput, PasswordInput } from '@fanours/ui';
import { Mail } from 'lucide-react';

interface ValueProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error?: string | undefined;
}

const errorProp = (error: string | undefined) => (error === undefined ? {} : { error });

export function EmailField({ value, onChange, error }: ValueProps) {
  const { t } = useI18n();
  return (
    <Input
      type="email"
      name="email"
      autoComplete="email"
      inputMode="email"
      label={t('auth.signin.email')}
      placeholder={t('auth.email.placeholder')}
      iconStart={<Mail className="size-4" />}
      value={value}
      onChange={onChange}
      {...errorProp(error)}
    />
  );
}

/** `current` : mot de passe existant. `new` : à choisir. `confirm` : à retaper. */
export function PasswordField({
  value,
  onChange,
  error,
  kind = 'current',
  hint,
}: ValueProps & { readonly kind?: 'current' | 'new' | 'confirm'; readonly hint?: string }) {
  const { t } = useI18n();
  const text = {
    current: ['auth.signin.password', 'auth.password.placeholder'],
    new: ['auth.password.new', 'auth.password.new.placeholder'],
    confirm: ['auth.password.confirm', 'auth.password.confirm.placeholder'],
  } as const;
  const [label, placeholder] = text[kind];
  return (
    <PasswordInput
      name={kind}
      autoComplete={kind === 'current' ? 'current-password' : 'new-password'}
      maxLength={200}
      label={t(label)}
      placeholder={t(placeholder)}
      showLabel={t('auth.password.show')}
      hideLabel={t('auth.password.hide')}
      value={value}
      onChange={onChange}
      {...(hint === undefined ? {} : { hint })}
      {...errorProp(error)}
    />
  );
}

export function CodeField({
  label,
  value,
  onChange,
  error,
  autoFocus = false,
}: ValueProps & { readonly label: string; readonly autoFocus?: boolean }) {
  const { t } = useI18n();
  return (
    <OtpInput
      label={label}
      value={value}
      onChange={onChange}
      digitLabel={(position, total) => t('auth.code.digit', { position, total })}
      autoFocus={autoFocus}
      {...errorProp(error)}
    />
  );
}
