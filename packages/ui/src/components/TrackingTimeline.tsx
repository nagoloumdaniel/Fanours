export interface TrackingTimelineEntry {
  readonly label: string;
  /** Date déjà formatée selon la locale. */
  readonly at: string;
  readonly location: string | null;
}

/** Faits du transporteur, le plus récent en tête. */
export function TrackingTimeline({
  label,
  entries,
}: {
  readonly label: string;
  /** Dans l'ordre chronologique. */
  readonly entries: ReadonlyArray<TrackingTimelineEntry>;
}) {
  return (
    <ol aria-label={label} reversed className="m-0 flex list-none flex-col p-0">
      {[...entries].reverse().map((entry, index) => (
        <li
          key={`${entry.at}-${entry.label}-${String(entries.length - index)}`}
          className="relative border-s border-line ps-5 pb-4 last:pb-0"
          aria-current={index === 0 ? 'step' : undefined}
        >
          <span
            aria-hidden="true"
            className={`absolute -start-1.5 top-1.5 size-3 rounded-full ${index === 0 ? 'bg-primary' : 'bg-line-strong'}`}
          />
          <p className="m-0 font-semibold">{entry.label}</p>
          <p className="m-0 text-sm break-words text-muted">
            {entry.at}
            {entry.location ? ` · ${entry.location}` : ''}
          </p>
        </li>
      ))}
    </ol>
  );
}
