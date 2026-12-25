'use client';

import { Eye, EyeOff, Lock } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { cx, fieldBorder, fieldClass } from './primitives.js';

interface FieldProps {
  readonly id: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly required: boolean;
  readonly children: ReactNode;
}

const describedBy = (id: string, hint?: string, error?: string): string | undefined =>
  cx(hint && `${id}-hint`, error && `${id}-error`) || undefined;

/** Libellé au-dessus, aide et erreur sous le champ : un seul endroit pour tous les champs. */
function Field({ id, label, hint, error, required, children }: FieldProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {required && (
          <span aria-hidden="true" className="text-error">
            {' *'}
          </span>
        )}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
    </div>
  );
}

interface TextFieldProps {
  readonly id?: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly name?: string;
  readonly hint?: string;
  readonly error?: string;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly maxLength?: number;
  readonly autoComplete?: string;
}

export interface InputProps extends TextFieldProps {
  readonly type?: 'email' | 'password' | 'text' | 'tel' | 'url' | 'number' | 'search';
  readonly inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode'];
  readonly iconStart?: ReactNode;
  readonly actionEnd?: ReactNode;
}

export function Input({
  id,
  label,
  hint,
  error,
  required = false,
  onChange,
  iconStart,
  actionEnd,
  type = 'text',
  ...rest
}: InputProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <Field id={fieldId} label={label} hint={hint} error={error} required={required}>
      <div className="relative flex items-center">
        {iconStart && (
          <span aria-hidden="true" className="pointer-events-none absolute start-4 text-muted">
            {iconStart}
          </span>
        )}
        <input
          {...rest}
          id={fieldId}
          type={type}
          required={required}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, hint, error)}
          className={cx(
            fieldClass,
            fieldBorder(error),
            'h-11 rounded-control',
            iconStart ? 'ps-11' : 'ps-4',
            actionEnd ? 'pe-12' : 'pe-4',
          )}
        />
        {actionEnd && <span className="absolute end-0">{actionEnd}</span>}
      </div>
    </Field>
  );
}

export interface PasswordInputProps extends Omit<InputProps, 'type' | 'actionEnd' | 'iconStart'> {
  readonly showLabel: string;
  readonly hideLabel: string;
}

export function PasswordInput({ showLabel, hideLabel, ...rest }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <Input
      {...rest}
      type={visible ? 'text' : 'password'}
      iconStart={<Lock className="size-4" />}
      actionEnd={
        <button
          type="button"
          aria-label={visible ? hideLabel : showLabel}
          onClick={() => setVisible(!visible)}
          className="inline-flex size-11 items-center justify-center rounded-control text-muted hover:text-primary"
        >
          <Icon aria-hidden="true" className="size-5" />
        </button>
      }
    />
  );
}

export interface TextareaProps extends TextFieldProps {
  readonly rows?: number;
}

export function Textarea({
  id,
  label,
  hint,
  error,
  required = false,
  onChange,
  rows = 4,
  ...rest
}: TextareaProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <Field id={fieldId} label={label} hint={hint} error={error} required={required}>
      <textarea
        {...rest}
        id={fieldId}
        rows={rows}
        required={required}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        className={cx(fieldClass, fieldBorder(error), 'rounded-lg px-4 py-3')}
      />
    </Field>
  );
}
