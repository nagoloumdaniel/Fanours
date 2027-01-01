import { StatusPill } from './Status.js';
import { surfaceClass, cx, type Tone } from './primitives.js';

/** Niveau de certitude d'un montant d'import (cahier §11). */
export type CostCertainty = 'validated' | 'estimated' | 'specialist_review' | 'incomplete';

const TONES: Readonly<Record<CostCertainty, Tone>> = {
  validated: 'success',
  estimated: 'warning',
  specialist_review: 'warning',
  incomplete: 'neutral',
};

export interface CostEstimatePanelProps {
  readonly certainty: CostCertainty;
  readonly certaintyLabel: string;
  /** Ce que le montant engage, en clair. */
  readonly summary: string;
  /** Montants déjà formatés par le serveur de prix : le panneau n'en calcule aucun. */
  readonly rows?: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly total?: { readonly label: string; readonly value: string } | undefined;
  readonly notes?: ReadonlyArray<string>;
}

export function CostEstimatePanel({
  certainty,
  certaintyLabel,
  summary,
  rows = [],
  total,
  notes = [],
}: CostEstimatePanelProps) {
  return (
    <div
      className={cx(surfaceClass, 'flex min-w-0 flex-col gap-3 p-4 text-sm')}
      data-certainty={certainty}
    >
      <div>
        <StatusPill tone={TONES[certainty]} label={certaintyLabel} />
      </div>
      <p className="m-0 font-semibold">{summary}</p>
      {(rows.length > 0 || total) && (
        <dl className="m-0 flex flex-col gap-1">
          {rows.map((row) => (
            <div key={row.label} className="flex flex-wrap justify-between gap-x-4">
              <dt className="text-muted">{row.label}</dt>
              <dd className="m-0 tabular-nums">{row.value}</dd>
            </div>
          ))}
          {total && (
            <div className="flex flex-wrap justify-between gap-x-4 border-t border-line pt-2 font-semibold">
              <dt>{total.label}</dt>
              <dd className="m-0 tabular-nums">{total.value}</dd>
            </div>
          )}
        </dl>
      )}
      {notes.map((note) => (
        <p key={note} className="m-0 break-words text-muted">
          {note}
        </p>
      ))}
    </div>
  );
}
