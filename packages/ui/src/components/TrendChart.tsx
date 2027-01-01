import { surfaceClass, cx } from './primitives.js';

export interface TrendSeries {
  readonly key: string;
  readonly label: string;
  /** Une valeur par jour ; `null` interrompt la courbe au lieu de l'inventer. */
  readonly points: readonly (number | null)[];
}

export interface TrendChartProps {
  readonly caption: string;
  readonly days: readonly string[];
  readonly dayLabel: string;
  /** Trois au plus, de même unité : elles partagent l'axe. */
  readonly series: readonly TrendSeries[];
  readonly format: (value: number) => string;
  /** Affichée à la place du graphique quand il n'y a rien à tracer. */
  readonly unavailable?: string;
}

const WIDTH = 600;
const HEIGHT = 200;
const PAD = 8;
/** Au-delà, les marqueurs se chevauchent : seul le dernier point est marqué. */
const MAX_MARKED = 31;

const MARKERS = ['circle', 'square', 'triangle'] as const;
type Marker = (typeof MARKERS)[number];

function Mark({ shape, x, y }: { readonly shape: Marker; readonly x: number; readonly y: number }) {
  if (shape === 'circle') return <circle data-marker={shape} cx={x} cy={y} r={4} />;
  if (shape === 'square') {
    return <rect data-marker={shape} x={x - 4} y={y - 4} width={8} height={8} />;
  }
  return <path data-marker={shape} d={`M${x} ${y - 5}L${x + 5} ${y + 4}H${x - 5}Z`} />;
}

export function TrendChart({
  caption,
  days,
  dayLabel,
  series,
  format,
  unavailable,
}: TrendChartProps) {
  const shown = series.slice(0, MARKERS.length);
  const known = shown.flatMap((s) => s.points.filter((v): v is number => v !== null));
  if (unavailable || known.length === 0) {
    return (
      <figure className={cx(surfaceClass, 'm-0 flex flex-col gap-2 p-4')}>
        <figcaption className="font-semibold">{caption}</figcaption>
        <p className="m-0 text-sm text-muted">{unavailable}</p>
      </figure>
    );
  }
  const max = Math.max(...known, 1);
  const x = (i: number) =>
    days.length < 2 ? WIDTH / 2 : PAD + (i * (WIDTH - 2 * PAD)) / (days.length - 1);
  const y = (value: number) => HEIGHT - PAD - (value / max) * (HEIGHT - 2 * PAD);
  const path = (points: TrendSeries['points']) =>
    points
      .map((v, i) =>
        v === null ? '' : `${i === 0 || points[i - 1] === null ? 'M' : 'L'}${x(i)} ${y(v)}`,
      )
      .join('');

  return (
    <figure className={cx(surfaceClass, 'm-0 flex min-w-0 flex-col gap-3 p-4')}>
      <figcaption className="font-semibold">{caption}</figcaption>
      <ul className="m-0 flex list-none flex-wrap gap-4 p-0 text-sm">
        {shown.map((s, index) => (
          <li key={s.key} className="flex items-center gap-2">
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className="size-3"
              style={{ fill: `var(--color-chart-${index + 1})` }}
            >
              <Mark shape={MARKERS[index]!} x={6} y={6} />
            </svg>
            {s.label}
          </li>
        ))}
      </ul>
      <div>
        <p className="m-0 text-xs tabular-nums text-muted">{format(max)}</p>
        <svg
          data-testid="trend-chart-plot"
          aria-hidden="true"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block h-auto w-full"
        >
          {[0, 0.5, 1].map((share) => (
            <line
              key={share}
              x1={0}
              x2={WIDTH}
              y1={y(max * share)}
              y2={y(max * share)}
              stroke="var(--color-chart-grid)"
            />
          ))}
          {shown.map((s, index) => {
            const color = `var(--color-chart-${index + 1})`;
            const last = s.points.reduce<number>((found, v, i) => (v === null ? found : i), -1);
            return (
              <g key={s.key} fill={color}>
                <path
                  data-series={s.key}
                  d={path(s.points)}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                />
                {s.points.map((v, i) => {
                  // Un point isolé n'a pas de trait : son marqueur est sa seule trace.
                  const alone = s.points[i - 1] == null && s.points[i + 1] == null;
                  return v !== null && (days.length <= MAX_MARKED || alone || i === last) ? (
                    <Mark key={days[i]} shape={MARKERS[index]!} x={x(i)} y={y(v)} />
                  ) : null;
                })}
              </g>
            );
          })}
        </svg>
        <p className="m-0 flex justify-between gap-2 text-xs tabular-nums text-muted">
          <span>{days[0]}</span>
          <span>{days.at(-1)}</span>
        </p>
      </div>
      <div tabIndex={0} role="region" aria-label={caption} className="max-h-56 overflow-auto">
        <table className="w-full border-collapse text-sm tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th scope="col" className="p-1 text-left font-semibold">
                {dayLabel}
              </th>
              {shown.map((s) => (
                <th key={s.key} scope="col" className="p-1 text-right font-semibold">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day, i) => (
              <tr key={day} className="border-t border-line">
                <th scope="row" className="p-1 text-left font-normal">
                  {day}
                </th>
                {shown.map((s) => (
                  <td key={s.key} className="p-1 text-right">
                    {s.points[i] == null ? '—' : format(s.points[i])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
