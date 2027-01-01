'use client';

import { useI18n } from '@fanours/i18n';
import { Button, ConfirmDialog, type ButtonProps } from '@fanours/ui';
import { useState } from 'react';

/**
 * Action destructive : le bouton ouvre une confirmation. La fenêtre se ferme avant l'appel,
 * l'erreur s'affiche donc là où l'écran la traite déjà.
 */
export function ConfirmButton({
  label,
  title = label,
  confirmLabel = label,
  cancelLabel,
  description,
  itemName,
  onConfirm,
  ...button
}: Omit<ButtonProps, 'children' | 'onClick' | 'title'> & {
  readonly label: string;
  readonly title?: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly description?: string;
  readonly itemName?: string;
  readonly onConfirm: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" {...button} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        title={title}
        confirmLabel={confirmLabel}
        cancelLabel={cancelLabel ?? t('common.cancel')}
        closeLabel={t('common.close')}
        processingLabel={t('common.loading')}
        {...(description ? { description } : {})}
        {...(itemName ? { itemName } : {})}
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false);
          onConfirm();
        }}
      />
    </>
  );
}
