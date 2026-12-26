'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import { Button, ConfirmDialog, Input, StatusPill, SystemState } from '@fanours/ui';
import { Inbox } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useStaff } from './context';

export function PageTitle({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2">
      <h1 className="m-0 text-3xl break-words">{title}</h1>
      {children}
    </header>
  );
}

export function Empty() {
  const { t } = useI18n();
  return (
    <SystemState
      variant="empty"
      title={t('admin.empty.title')}
      description={t('admin.empty.description')}
      icon={<Inbox className="size-6" />}
    />
  );
}

/** Barre de filtres : chaque saisie filtre aussitôt, sans bouton. */
export function FilterBar({
  search,
  onSearch,
  children,
}: {
  readonly search: string;
  readonly onSearch: (value: string) => void;
  readonly children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Input
        type="search"
        label={t('admin.filter.search')}
        placeholder={t('admin.filter.search.placeholder')}
        value={search}
        onChange={onSearch}
      />
      {children}
    </div>
  );
}

/** Bouton d'action : une confirmation, puis l'appel. L'échec reste dans la fenêtre. */
export function ConfirmAction({
  label,
  description,
  onConfirm,
  variant = 'secondary',
}: {
  readonly label: string;
  readonly description?: string;
  readonly onConfirm: () => Promise<void>;
  readonly variant?: 'primary' | 'secondary';
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        tone="default"
        title={t('admin.confirm.title')}
        itemName={label}
        confirmLabel={label}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        processingLabel={t('admin.confirm.processing')}
        errorMessage={t('admin.confirm.failed')}
        {...(description ? { description } : {})}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          await onConfirm();
          setOpen(false);
        }}
      />
    </>
  );
}

export interface PendingChange {
  readonly id: string;
  readonly status: string;
  readonly requestedBy: string;
  readonly title: string;
  readonly details: readonly string[];
}

/** Demandes à deux personnes : qui a demandé, ce qui reste à faire, et par qui. */
export function FourEyes({
  changes,
  path,
  canApprove,
  canExecute,
  onDone,
  onExecuted,
  executeLabel = 'admin.fourEyes.execute',
  title = 'admin.fourEyes.title',
}: {
  readonly changes: readonly PendingChange[];
  /** Ex. `admin/business-approvals`. */
  readonly path: string;
  readonly canApprove: boolean;
  readonly canExecute: boolean;
  readonly onDone: () => void;
  /** Réponse de l'exécution, quand elle en porte une (un fichier). */
  readonly onExecuted?: (result: unknown) => void;
  readonly title?: MessageKey;
  readonly executeLabel?: MessageKey;
}) {
  const { t } = useI18n();
  const { userId, csrfToken } = useStaff();
  const act = (id: string, step: 'approve' | 'execute') => async () => {
    const result = await api(`${path}/${id}/${step}`, { body: {}, csrf: csrfToken });
    if (step === 'execute') onExecuted?.(result);
    onDone();
  };
  return (
    <section aria-label={t(title)} className="flex flex-col gap-3">
      <h2 className="m-0 text-xl">{t(title)}</h2>
      {changes.length === 0 ? (
        <p className="m-0 text-muted">{t('admin.fourEyes.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {changes.map((change) => {
            const own = change.requestedBy === userId;
            const pending = change.status === 'pending';
            return (
              <li
                key={change.id}
                className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
              >
                <div>
                  <StatusPill
                    tone={pending ? 'warning' : 'info'}
                    label={t(pending ? 'admin.fourEyes.pending' : 'admin.fourEyes.approved')}
                  />
                </div>
                <p className="m-0 font-semibold break-words">{change.title}</p>
                {change.details.map((detail) => (
                  <p key={detail} className="m-0 text-sm break-words text-muted">
                    {detail}
                  </p>
                ))}
                <p className="m-0 text-sm">
                  {t(own ? 'admin.fourEyes.own' : 'admin.fourEyes.other')}
                </p>
                <div className="flex flex-wrap gap-2">
                  {pending && !own && canApprove && (
                    <ConfirmAction
                      variant="primary"
                      label={t('admin.fourEyes.approve')}
                      description={change.title}
                      onConfirm={act(change.id, 'approve')}
                    />
                  )}
                  {!pending && canExecute && (
                    <ConfirmAction
                      variant="primary"
                      label={t(executeLabel)}
                      description={change.title}
                      onConfirm={act(change.id, 'execute')}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Un bloc titré d'un écran d'équipe. */
export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <h2 className="m-0 text-xl">{title}</h2>
      {children}
    </section>
  );
}

export const cardClass = 'flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4';
export const linkClass =
  'inline-flex min-h-11 items-center font-semibold break-words text-ink underline';
