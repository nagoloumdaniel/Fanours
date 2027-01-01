'use client';

import { useI18n } from '@fanours/i18n';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { pathFor } from '@/lib/locale';

export function BackLink({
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
      className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-medium text-ink underline underline-offset-4"
    >
      <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
      {children}
    </Link>
  );
}
