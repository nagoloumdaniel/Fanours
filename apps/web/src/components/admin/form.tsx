'use client';

import { useI18n } from '@fanours/i18n';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { mediaUrl } from '@/lib/media';
import { useSubmit, type FailureMessages } from '@/lib/forms';
import { useStaff } from './context';

/** Envoi d'un formulaire d'équipe, avec un retour « Enregistré » annoncé. */
export function useSave(messages: FailureMessages = {}) {
  const form = useSubmit({ validation_failed: 'bo.failed', conflict: 'bo.failed', ...messages });
  const [saved, setSaved] = useState(false);
  return {
    ...form,
    saved,
    submit: (action: () => Promise<void>) => {
      const send = form.submit(async () => {
        setSaved(false);
        await action();
        setSaved(true);
      });
      return send;
    },
  };
}

export function Feedback({
  error,
  saved,
}: {
  readonly error: string | undefined;
  readonly saved?: boolean;
}) {
  const { t } = useI18n();
  return (
    <p role="status" className={`m-0 text-sm ${error ? 'text-error' : 'text-muted'}`}>
      {error ?? (saved ? t('bo.saved') : '')}
    </p>
  );
}

/** Envoie l'image dès son choix ; le formulaire garde la clé rendue par l'API. */
export function ImageField({
  value,
  onChange,
  children,
}: {
  readonly value: string | null;
  readonly onChange: (storageKey: string) => void;
  readonly children?: ReactNode;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSubmit({ validation_failed: 'bo.failed' });
  const url = mediaUrl(value);

  const upload = (file: File | undefined) => {
    if (!file) return;
    form.submit(async () => {
      const sent = await api<{ storageKey: string }>('admin/media', { file, csrf: csrfToken });
      onChange(sent.storageKey);
    })();
  };

  return (
    <div className="flex flex-col gap-2">
      {url && (
        <img
          src={url}
          alt={t('bo.image.current')}
          width={160}
          height={160}
          className="size-40 rounded-2xl border border-line object-cover"
        />
      )}
      <label className="flex flex-col gap-2 text-sm font-medium">
        {t('bo.image.choose')}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={form.pending}
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = '';
          }}
          className="max-w-full text-sm file:me-3 file:min-h-11 file:rounded-full file:border file:border-line file:bg-surface file:px-4 file:text-ink"
        />
      </label>
      <Feedback error={form.error} />
      {children}
    </div>
  );
}
