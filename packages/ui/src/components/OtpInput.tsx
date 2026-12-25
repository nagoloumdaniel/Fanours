'use client';

import { useId, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cx, fieldBorder, fieldClass } from './primitives.js';

export interface OtpInputProps {
  readonly label: string;
  /** Chiffres saisis, sans trou. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Nom accessible d’une case, ex. « Chiffre 1 sur 6 ». */
  readonly digitLabel: (position: number, total: number) => string;
  readonly length?: number;
  readonly error?: string;
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
}

export function OtpInput({
  label,
  value,
  onChange,
  digitLabel,
  length = 6,
  error,
  disabled = false,
  autoFocus = false,
}: OtpInputProps) {
  const id = useId();
  const boxes = useRef<Array<HTMLInputElement | null>>([]);

  const focus = (index: number) => boxes.current[Math.max(0, Math.min(index, length - 1))]?.focus();

  /** Écrit un ou plusieurs chiffres à partir d’une case : frappe, collage, remplissage auto. */
  function write(index: number, raw: string) {
    const digits = raw.replace(/\D/g, '');
    if (digits === '') return;
    const start = Math.min(index, value.length);
    const next = (value.slice(0, start) + digits + value.slice(start + digits.length)).slice(
      0,
      length,
    );
    onChange(next);
    focus(start + digits.length);
  }

  function onKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace') {
      event.preventDefault();
      const target = index < value.length ? index : value.length - 1;
      if (target < 0) return;
      onChange(value.slice(0, target) + value.slice(target + 1));
      focus(index < value.length ? index - 1 : target);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      focus(index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  }

  function onPaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    const digits = event.clipboardData.getData('text').replace(/\D/g, '');
    // Un code entier remplit toujours depuis la première case.
    write(digits.length >= length ? 0 : index, digits);
  }

  return (
    <fieldset
      className="m-0 min-w-0 border-0 p-0"
      aria-describedby={error ? `${id}-error` : undefined}
      disabled={disabled}
    >
      <legend className="mb-1.5 p-0 text-sm font-medium">{label}</legend>
      {/* Les chiffres se lisent de gauche à droite, même dans une page RTL. */}
      <div dir="ltr" className="grid auto-cols-fr grid-flow-col gap-2">
        {Array.from({ length }, (_, index) => (
          <input
            key={index}
            ref={(element) => {
              boxes.current[index] = element;
            }}
            type="text"
            inputMode="numeric"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            aria-label={digitLabel(index + 1, length)}
            aria-invalid={error ? true : undefined}
            autoFocus={autoFocus && index === 0}
            value={value[index] ?? ''}
            onChange={(event) => {
              const typed = event.target.value;
              const previous = value[index] ?? '';
              // Case déjà remplie : seul le nouveau caractère compte.
              write(
                index,
                previous && typed.length === 2 ? typed.replace(previous, '') || previous : typed,
              );
            }}
            onKeyDown={(event) => onKeyDown(index, event)}
            onPaste={(event) => onPaste(index, event)}
            onFocus={(event) => event.target.select()}
            className={cx(
              fieldClass,
              fieldBorder(error),
              'h-12 rounded-md p-0 text-center text-lg font-semibold tabular-nums',
            )}
          />
        ))}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs text-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}
