import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './primitives.js';

export interface TabItem {
  readonly id: string;
  readonly label: string;
}

export interface TabsProps {
  readonly label: string;
  readonly tabs: ReadonlyArray<TabItem>;
  readonly activeId: string;
  readonly onChange: (id: string) => void;
  /** Contenu du panneau actif. */
  readonly children: ReactNode;
}

export function Tabs({ label, tabs, activeId, onChange, children }: TabsProps) {
  const prefix = useId();

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = tabs.findIndex((tab) => tab.id === activeId);
    const targets: Record<string, number> = {
      ArrowRight: (current + 1) % tabs.length,
      ArrowLeft: (current - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const index = targets[event.key];
    const next = index === undefined ? undefined : tabs[index];
    if (!next) return;
    event.preventDefault();
    onChange(next.id);
    document.getElementById(`${prefix}-tab-${next.id}`)?.focus();
  };

  return (
    <div>
      <div
        role="tablist"
        tabIndex={-1}
        aria-label={label}
        onKeyDown={onKeyDown}
        className="flex max-w-full gap-1 overflow-x-auto rounded-control border border-line bg-surface p-1"
      >
        {tabs.map((tab) => {
          const selected = tab.id === activeId;
          return (
            <button
              key={tab.id}
              id={`${prefix}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${prefix}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              className={cx(
                'min-h-11 flex-1 rounded-control px-4 text-sm font-semibold whitespace-nowrap -outline-offset-2',
                selected ? 'bg-accent text-ink' : 'text-muted hover:bg-surface-secondary',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        id={`${prefix}-panel`}
        role="tabpanel"
        aria-labelledby={`${prefix}-tab-${activeId}`}
        tabIndex={0}
        className="pt-4"
      >
        {children}
      </div>
    </div>
  );
}
