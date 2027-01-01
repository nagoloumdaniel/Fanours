'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import { Button, Skeleton, buttonClass, type ButtonProps } from '@fanours/ui';
import { CircleAlert, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { pathFor } from '@/lib/locale';

export function AuthHeading({ title, body }: { readonly title: string; readonly body?: string }) {
  return (
    <div className="mb-4 flex flex-col gap-1.5">
      <h1 className="m-0 text-2xl sm:text-3xl">{title}</h1>
      {body && <p className="m-0 text-sm text-muted">{body}</p>}
    </div>
  );
}

export function FormError({ message }: { readonly message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p
      role="alert"
      className="m-0 flex items-start gap-2 rounded-md bg-error-bg px-3 py-2 text-sm text-error"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  );
}

/** Bouton d'envoi : pendant l'attente, il garde un libellé d'action. */
export function SubmitButton({
  pending,
  pendingLabel,
  children,
  ...rest
}: ButtonProps & { readonly pending: boolean; readonly pendingLabel: MessageKey }) {
  const { t } = useI18n();
  return (
    <Button {...rest} type="submit" fullWidth aria-busy={pending || undefined} disabled={pending}>
      {pending ? t(pendingLabel) : children}
    </Button>
  );
}

export function TextLink({
  path,
  children,
}: {
  readonly path: string;
  readonly children: ReactNode;
}) {
  const { locale } = useI18n();
  return (
    <Link
      href={pathFor(locale, path)}
      className="-my-1 inline-flex min-h-11 items-center text-sm text-ink underline"
    >
      {children}
    </Link>
  );
}

/** Fin d'une étape : ce qui s'est passé et la suite, en un seul lien principal. */
export function Done({
  icon: Icon,
  title,
  body,
  path,
  action,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly body: string;
  readonly path: string;
  readonly action: string;
}) {
  const { locale } = useI18n();
  return (
    <div role="status" className="flex flex-col items-start gap-3">
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-md bg-accent"
      >
        <Icon className="size-6" />
      </span>
      <AuthHeading title={title} body={body} />
      <Link href={pathFor(locale, path)} className={buttonClass('primary', 'md', 'w-full')}>
        {action}
      </Link>
    </div>
  );
}

export function FormSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">{t('common.loading')}</span>
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-11" />
      <Skeleton className="h-11" />
    </div>
  );
}
