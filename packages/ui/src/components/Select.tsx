'use client';

import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cx, fieldBorder, fieldClass, menuClass, menuItemClass } from './primitives.js';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  /** Intertitre : les options d'un même groupe doivent se suivre. */
  readonly group?: string;
}

export interface SelectProps {
  readonly id?: string;
  readonly label: string;
  readonly placeholder: string;
  readonly emptyLabel: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: ReadonlyArray<SelectOption>;
  readonly name?: string;
  readonly error?: string;
  readonly required?: boolean;
  readonly disabled?: boolean;
}

/**
 * La liste passe dans la couche supérieure (API popover) : ni modale ni conteneur
 * défilant ne la coupent. Elle s'ouvre vers le haut quand la place manque en bas.
 */
function place(trigger: HTMLElement, list: HTMLElement): void {
  const rect = trigger.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - 8;
  const above = rect.top - 8;
  const up = below < Math.min(list.scrollHeight, 256) && above > below;
  Object.assign(list.style, {
    left: `${String(rect.left)}px`,
    width: `${String(rect.width)}px`,
    top: up ? 'auto' : `${String(rect.bottom + 4)}px`,
    bottom: up ? `${String(window.innerHeight - rect.top + 4)}px` : 'auto',
    maxHeight: `${String(Math.min(256, up ? above : below))}px`,
  });
}

/** Liste déroulante unique (remplace Select et AdminSelect de Cyna). */
export function Select({
  id,
  label,
  placeholder,
  emptyLabel,
  value,
  onChange,
  options,
  name,
  error,
  required = false,
  disabled = false,
}: SelectProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const selected = options.find((option) => option.value === value);
  const enabled = options.flatMap((option, index) => (option.disabled ? [] : [index]));

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [open]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const trigger = document.getElementById(fieldId);
    if (!open || !list || !trigger) return undefined;
    if (typeof list.showPopover === 'function') list.showPopover();
    const follow = () => place(trigger, list);
    follow();
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
    };
  }, [open, fieldId, options.length]);

  useEffect(() => {
    if (!open) return;
    const node = document.getElementById(`${listId}-${String(active)}`);
    if (typeof node?.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [open, active, listId]);

  const show = () => {
    const current = options.findIndex((option) => option.value === value);
    setActive(current >= 0 ? current : (enabled[0] ?? -1));
    setOpen(true);
  };

  const pick = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    setOpen(false);
  };

  const move = (step: number) => {
    const at = enabled.indexOf(active) + step;
    const next = enabled[Math.max(0, Math.min(at, enabled.length - 1))];
    if (next !== undefined) setActive(next);
  };

  const search = (char: string) => {
    const now = Date.now();
    const text = (now - typed.current.at > 500 ? '' : typed.current.text) + char.toLowerCase();
    typed.current = { text, at: now };
    const found = enabled.find((i) => options[i]?.label.toLowerCase().startsWith(text));
    if (found !== undefined) setActive(found);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const { key } = event;
    const printable = key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) {
        event.preventDefault();
        show();
      } else if (printable) {
        show();
        search(key);
      }
      return;
    }
    if (key === 'Tab') {
      setOpen(false);
      return;
    }
    if (printable) {
      search(key);
      return;
    }
    const actions: Record<string, () => void> = {
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Home: () => move(-options.length),
      End: () => move(options.length),
      Enter: () => pick(active),
      ' ': () => pick(active),
      Escape: () => setOpen(false),
    };
    const action = actions[key];
    if (!action) return;
    event.preventDefault();
    // Échap ne doit pas fermer aussi la modale qui contient la liste.
    event.stopPropagation();
    action();
  };

  return (
    <div ref={rootRef} className="flex min-w-0 flex-col gap-1.5">
      <label id={`${fieldId}-label`} htmlFor={fieldId} className="text-sm font-medium">
        {label}
        {required && (
          <span aria-hidden="true" className="text-error">
            {' *'}
          </span>
        )}
      </label>
      <div className="relative">
        <button
          id={fieldId}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && active >= 0 ? `${listId}-${String(active)}` : undefined}
          aria-labelledby={`${fieldId}-label`}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          disabled={disabled}
          onClick={(event) => {
            // Safari ne donne pas le focus au clic : sans lui, Échap fermerait la modale.
            event.currentTarget.focus();
            if (open) setOpen(false);
            else show();
          }}
          onKeyDown={onKeyDown}
          className={cx(
            fieldClass,
            fieldBorder(error),
            'flex h-11 items-center justify-between gap-2 rounded-control pr-4 pl-4 text-left',
          )}
        >
          <span className={cx('truncate', !selected && 'text-muted')}>
            {selected?.label ?? placeholder}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cx(
              'size-4 shrink-0 text-muted transition-transform duration-(--duration-fast)',
              open && 'rotate-180',
            )}
          />
        </button>
        {name && <input type="hidden" name={name} value={value} />}
        {open && (
          <ul
            ref={listRef}
            popover="manual"
            id={listId}
            role="listbox"
            aria-labelledby={`${fieldId}-label`}
            className={cx(
              menuClass,
              'pop-in fixed inset-auto z-(--z-dropdown) m-0 overflow-y-auto text-ink',
            )}
          >
            {options.length === 0 && (
              <li
                role="option"
                aria-selected={false}
                aria-disabled
                className={cx(menuItemClass, 'text-muted')}
              >
                {emptyLabel}
              </li>
            )}
            {options.map((option, index) => (
              <li key={option.value} role="presentation">
                {option.group && option.group !== options[index - 1]?.group && (
                  <span className="block px-3 pt-2 pb-1 text-xs font-semibold text-muted">
                    {option.group}
                  </span>
                )}
                <div
                  id={`${listId}-${String(index)}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={option.value === value}
                  aria-disabled={option.disabled || undefined}
                  onMouseEnter={() => !option.disabled && setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(index)}
                  className={cx(
                    menuItemClass,
                    'justify-between',
                    index === active && 'bg-accent',
                    option.value === value && 'font-semibold',
                    option.disabled && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <span className="truncate">{option.label}</span>
                  {option.value === value && (
                    <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && (
        <p id={`${fieldId}-error`} role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
    </div>
  );
}
