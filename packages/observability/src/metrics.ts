// Exposition Prometheus minimale : compteurs et histogramme de durées.
// shortcut: en mémoire, par processus ; passer à OpenTelemetry au premier collecteur réel.
const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

type Labels = Readonly<Record<string, string>>;

interface Series {
  readonly labels: string;
  readonly buckets: number[];
  count: number;
  sum: number;
}

const render = (labels: Labels) =>
  Object.entries(labels)
    .map(([key, value]) => `${key}="${value.replace(/[\\"\n]/g, '_')}"`)
    .join(',');

/** Une famille de métriques : `<nom>_total`, puis l'histogramme `<nom>_duration_seconds`. */
export function createMetrics(name: string) {
  const series = new Map<string, Series>();
  return {
    observe(labels: Labels, seconds: number): void {
      const key = render(labels);
      let entry = series.get(key);
      if (!entry) {
        entry = { labels: key, buckets: BUCKETS.map(() => 0), count: 0, sum: 0 };
        series.set(key, entry);
      }
      entry.count += 1;
      entry.sum += seconds;
      BUCKETS.forEach((limit, index) => {
        if (seconds <= limit) entry.buckets[index] = (entry.buckets[index] ?? 0) + 1;
      });
    },
    render(): string {
      const total = `${name}_total`;
      const duration = `${name}_duration_seconds`;
      const all = [...series.values()];
      return [
        `# TYPE ${total} counter`,
        ...all.map((s) => `${total}{${s.labels}} ${s.count}`),
        `# TYPE ${duration} histogram`,
        ...all.flatMap((s) => [
          ...BUCKETS.map((le, i) => `${duration}_bucket{${s.labels},le="${le}"} ${s.buckets[i]}`),
          `${duration}_bucket{${s.labels},le="+Inf"} ${s.count}`,
          `${duration}_sum{${s.labels}} ${s.sum}`,
          `${duration}_count{${s.labels}} ${s.count}`,
        ]),
        '',
      ].join('\n');
    },
  };
}

export type Metrics = ReturnType<typeof createMetrics>;
