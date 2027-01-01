import { surfaceClass, cx } from './primitives.js';

export interface QuoteRevisionSide {
  readonly revisionNo: number;
  readonly totalMinor: number;
  readonly lines: ReadonlyArray<{
    readonly variantId: string;
    readonly name: string;
    readonly quantity: number;
    readonly unitAmountMinor: number;
  }>;
}

export interface QuoteRevisionDiffProps {
  readonly previous: QuoteRevisionSide;
  readonly current: QuoteRevisionSide;
  readonly formatMoney: (amountMinor: number) => string;
  readonly labels: {
    readonly title: string;
    readonly total: string;
    /** Ligne ajoutée ou retirée. */
    readonly absent: string;
    readonly unchanged: string;
  };
}

/** Ce qui change d'une offre à la suivante : avant, puis après, sans couleur seule. */
export function QuoteRevisionDiff({
  previous,
  current,
  formatMoney,
  labels,
}: QuoteRevisionDiffProps) {
  const ids = [...new Set([...previous.lines, ...current.lines].map((line) => line.variantId))];
  const describe = (side: QuoteRevisionSide, id: string) => {
    const line = side.lines.find((candidate) => candidate.variantId === id);
    return line ? `${line.quantity} × ${formatMoney(line.unitAmountMinor)}` : labels.absent;
  };
  const changes = ids.flatMap((id) => {
    const before = describe(previous, id);
    const after = describe(current, id);
    const name = [...current.lines, ...previous.lines].find((line) => line.variantId === id)!.name;
    return before === after ? [] : [{ id, name, before, after }];
  });
  if (previous.totalMinor !== current.totalMinor) {
    changes.push({
      id: 'total',
      name: labels.total,
      before: formatMoney(previous.totalMinor),
      after: formatMoney(current.totalMinor),
    });
  }

  return (
    <div className={cx(surfaceClass, 'flex min-w-0 flex-col gap-2 p-4 text-sm')}>
      <h3 className="m-0 text-base">{labels.title}</h3>
      {changes.length === 0 ? (
        <p className="m-0 text-muted">{labels.unchanged}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {changes.map((change) => (
            <li key={change.id} className="flex flex-wrap justify-between gap-x-4">
              <span className="min-w-0 break-words">{change.name}</span>
              <span className="tabular-nums">
                <del className="text-muted">{change.before}</del>{' '}
                <ins className="font-semibold no-underline">{change.after}</ins>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
