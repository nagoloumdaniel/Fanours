import { Check } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cx } from './primitives.js';

export interface ChoiceProps {
  readonly id?: string;
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly description?: string;
  readonly error?: string;
  readonly disabled?: boolean;
  /** Libellé réservé aux lecteurs d'écran (case de ligne d'un tableau). */
  readonly hideLabel?: boolean;
}

interface ChoiceRowProps
  extends Pick<ChoiceProps, 'label' | 'description' | 'error' | 'hideLabel'> {
  readonly id: string;
  readonly control: ReactNode;
}

function ChoiceRow({ id, label, description, error, control, hideLabel }: ChoiceRowProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-11 items-center gap-3">
        {hideLabel ? (
          // Le libellé entoure le contrôle : la cible garde 44 px.
          <label htmlFor={id} className="inline-flex size-11 items-center justify-center">
            {control}
            <span className="sr-only">{label}</span>
          </label>
        ) : (
          <>
            {control}
            <label htmlFor={id} className="min-w-0 flex-1 py-2 text-sm">
              {label}
            </label>
          </>
        )}
      </div>
      {description && (
        <p id={`${id}-description`} className="text-xs text-muted">
          {description}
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

const describedBy = (id: string, description?: string, error?: string): string | undefined =>
  cx(description && `${id}-description`, error && `${id}-error`) || undefined;

const boxClass =
  'peer size-6 shrink-0 appearance-none border border-line-input bg-surface disabled:opacity-50';

export function Checkbox({ id, checked, onChange, disabled = false, ...text }: ChoiceProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <ChoiceRow
      {...text}
      id={fieldId}
      control={
        <span className="relative inline-flex shrink-0">
          <input
            id={fieldId}
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked)}
            aria-invalid={text.error ? true : undefined}
            aria-describedby={describedBy(fieldId, text.description, text.error)}
            className={cx(boxClass, 'rounded-xs checked:border-primary checked:bg-primary')}
          />
          <Check
            aria-hidden="true"
            strokeWidth={3}
            className="pointer-events-none absolute inset-1 size-4 text-on-primary opacity-0 peer-checked:opacity-100"
          />
        </span>
      }
    />
  );
}

export interface RadioProps extends ChoiceProps {
  readonly name: string;
}

export function Radio({ id, name, checked, onChange, disabled = false, ...text }: RadioProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <ChoiceRow
      {...text}
      id={fieldId}
      control={
        <input
          id={fieldId}
          type="radio"
          name={name}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={describedBy(fieldId, text.description, text.error)}
          className={cx(boxClass, 'rounded-full checked:border-8 checked:border-primary')}
        />
      }
    />
  );
}

export function Switch({ id, checked, onChange, disabled = false, ...text }: ChoiceProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <ChoiceRow
      {...text}
      id={fieldId}
      control={
        <button
          id={fieldId}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-describedby={describedBy(fieldId, text.description, text.error)}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className={cx(
            'relative h-7 w-12 shrink-0 rounded-control transition-colors duration-(--duration-fast)',
            'disabled:cursor-not-allowed disabled:opacity-50',
            checked ? 'bg-primary' : 'bg-line-strong',
          )}
        >
          <span
            aria-hidden="true"
            className={cx(
              'absolute top-1 left-1 size-5 rounded-full bg-surface transition-transform duration-(--duration-fast) ease-out',
              checked && 'translate-x-5',
            )}
          />
        </button>
      }
    />
  );
}
