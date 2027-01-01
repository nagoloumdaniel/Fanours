'use client';

import { TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton } from './Button.js';
import { cx } from './primitives.js';

export interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly description?: string;
  readonly closeLabel: string;
  readonly children?: ReactNode;
  /** Pictogramme à gauche du titre (ex. avertissement). */
  readonly icon?: ReactNode;
  /** `false` pendant une opération en cours : Échap, voile et croix sont inactifs. */
  readonly dismissible?: boolean;
  readonly variant?: 'dialog' | 'sheet';
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Dialog(props: DialogProps) {
  return props.open && typeof document !== 'undefined'
    ? createPortal(<DialogPanel {...props} />, document.body)
    : null;
}

function DialogPanel({
  onClose,
  title,
  description,
  closeLabel,
  children,
  icon,
  dismissible = true,
  variant = 'dialog',
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const panel = panelRef.current;
    const target =
      panel?.querySelector<HTMLElement>('[data-autofocus]') ??
      panel?.querySelector<HTMLElement>(FOCUSABLE);
    (target ?? panel)?.focus();
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (dismissible) onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [...(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    const edge = event.shiftKey ? first : last;
    if (document.activeElement === edge || document.activeElement === panelRef.current) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-(--z-overlay) flex items-end justify-center bg-overlay md:items-center md:p-4"
      onKeyDown={onKeyDown}
      onMouseDown={(event) => {
        if (dismissible && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cx(
          'pop-in glass max-h-[85dvh] w-full overflow-y-auto overscroll-contain p-6 shadow-lg md:max-w-md md:rounded-xl',
          variant === 'sheet' ? 'rounded-t-xl' : 'mx-4 mb-4 rounded-xl md:m-0',
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            {icon}
            <div className="flex min-w-0 flex-col gap-1">
              <h2 id={titleId} className="m-0 text-xl">
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="m-0 text-sm text-muted">
                  {description}
                </p>
              )}
            </div>
          </div>
          <IconButton
            label={closeLabel}
            icon={<X className="size-5" />}
            disabled={!dismissible}
            onClick={onClose}
            className="-mt-2 -mr-2"
          />
        </div>
        {children && <div className="mt-4">{children}</div>}
      </div>
    </div>
  );
}

export function BottomSheet(props: Omit<DialogProps, 'variant'>) {
  return <Dialog {...props} variant="sheet" />;
}

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  /** Objet visé, affiché en évidence (ex. nom à supprimer). */
  readonly itemName?: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly closeLabel: string;
  readonly processingLabel: string;
  /** Message neutre si `onConfirm` échoue : jamais le détail technique. */
  readonly errorMessage?: string;
  readonly tone?: 'danger' | 'default';
  readonly onConfirm: () => void | Promise<void>;
  readonly onCancel: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  return props.open ? <ConfirmPanel {...props} /> : null;
}

function ConfirmPanel({
  title,
  description,
  itemName,
  confirmLabel,
  cancelLabel,
  closeLabel,
  processingLabel,
  errorMessage,
  tone = 'danger',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={title}
      closeLabel={closeLabel}
      onClose={onCancel}
      dismissible={!busy}
      {...(description ? { description } : {})}
      {...(tone === 'danger'
        ? {
            icon: (
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-error-bg text-error">
                <TriangleAlert aria-hidden="true" className="size-5" />
              </span>
            ),
          }
        : {})}
    >
      {itemName && (
        <p className="m-0 mb-4 truncate rounded-md bg-surface-secondary px-4 py-3 text-sm font-semibold">
          {itemName}
        </p>
      )}
      {failed && errorMessage && (
        <p role="alert" className="text-sm text-error">
          {errorMessage}
        </p>
      )}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:justify-between">
        <Button variant="secondary" data-autofocus disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          disabled={busy}
          onClick={() => void run()}
        >
          {busy ? processingLabel : confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
