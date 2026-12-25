'use client';

import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from './Button.js';
import { ConfirmDialog } from './Dialog.js';
import { cx, toneClass } from './primitives.js';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  readonly duration?: number;
}

interface ToastItem extends ToastOptions {
  readonly id: number;
  readonly tone: ToastTone;
  readonly title: string;
  readonly message: string | undefined;
}

export interface ConfirmOptions {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly tone?: 'danger' | 'default';
}

interface State {
  readonly toasts: ReadonlyArray<ToastItem>;
  readonly confirm: (ConfirmOptions & { readonly resolve: (ok: boolean) => void }) | null;
}

const EMPTY: State = { toasts: [], confirm: null };
let state = EMPTY;
let lastId = 0;
const listeners = new Set<() => void>();

function set(next: State): void {
  state = next;
  listeners.forEach((listener) => listener());
}

function push(tone: ToastTone, title: string, message?: string, options?: ToastOptions): void {
  lastId += 1;
  const toast = { ...options, id: lastId, tone, title, message };
  set({ ...state, toasts: [...state.toasts.slice(-3), toast] });
}

const dismiss = (id: number) =>
  set({ ...state, toasts: state.toasts.filter((toast) => toast.id !== id) });

/** Utilisable hors de React (services, intercepteurs). Côté client uniquement. */
export const notify = {
  success: (title: string, message?: string, options?: ToastOptions) =>
    push('success', title, message, options),
  error: (title: string, message?: string, options?: ToastOptions) =>
    push('error', title, message, options),
  warning: (title: string, message?: string, options?: ToastOptions) =>
    push('warning', title, message, options),
  info: (title: string, message?: string, options?: ToastOptions) =>
    push('info', title, message, options),
};

function answer(ok: boolean): void {
  const pending = state.confirm;
  set({ ...state, confirm: null });
  pending?.resolve(ok);
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    // Une nouvelle demande annule la précédente : aucune promesse ne reste en attente.
    state.confirm?.resolve(false);
    set({ ...state, confirm: { ...options, resolve } });
  });
}

export function resetFeedback(): void {
  state.confirm?.resolve(false);
  set(EMPTY);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const ICONS = { success: CircleCheck, error: CircleX, warning: TriangleAlert, info: Info };

function ToastView({ toast, closeLabel }: { toast: ToastItem; closeLabel: string }) {
  const { id, tone, title, message } = toast;
  const duration = toast.duration ?? (tone === 'error' ? 8000 : 4500);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(duration);
  const Icon = ICONS[tone];

  useEffect(() => {
    if (paused) return undefined;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => dismiss(id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current -= Date.now() - startedAt;
    };
  }, [id, paused]);

  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pop-in glass pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-lg p-3 shadow-lg sm:max-w-sm"
    >
      <span
        aria-hidden="true"
        className={cx(
          'flex size-8 shrink-0 items-center justify-center rounded-full',
          toneClass[tone],
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 py-1">
        <p className="m-0 text-sm font-semibold">{title}</p>
        {message && <p className="m-0 text-xs text-muted">{message}</p>}
      </div>
      <IconButton label={closeLabel} icon={<X className="size-4" />} onClick={() => dismiss(id)} />
      <span
        aria-hidden="true"
        className={cx(
          'toast-progress absolute bottom-0 left-0 h-0.5 w-full',
          toneClass[tone],
          'bg-current',
        )}
        style={{
          animationDuration: `${String(duration)}ms`,
          animationPlayState: paused ? 'paused' : 'running',
        }}
      />
    </div>
  );
}

export interface NotifyProviderProps {
  readonly children: ReactNode;
  readonly labels: {
    readonly region: string;
    readonly close: string;
    readonly confirm: string;
    readonly cancel: string;
    readonly processing: string;
  };
}

export function NotifyProvider({ children, labels }: NotifyProviderProps) {
  const { toasts, confirm } = useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY,
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <>
      {children}
      {mounted &&
        createPortal(
          <div
            role="region"
            aria-label={labels.region}
            aria-live="polite"
            className="pointer-events-none fixed top-4 right-4 left-4 z-(--z-toast) flex flex-col items-end gap-2"
          >
            {toasts.map((toast) => (
              <ToastView key={toast.id} toast={toast} closeLabel={labels.close} />
            ))}
          </div>,
          document.body,
        )}
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.title}
          {...(confirm.message ? { description: confirm.message } : {})}
          tone={confirm.tone ?? 'danger'}
          confirmLabel={confirm.confirmLabel ?? labels.confirm}
          cancelLabel={confirm.cancelLabel ?? labels.cancel}
          closeLabel={labels.close}
          processingLabel={labels.processing}
          onConfirm={() => answer(true)}
          onCancel={() => answer(false)}
        />
      )}
    </>
  );
}
