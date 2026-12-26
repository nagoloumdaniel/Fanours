// Tickets : priorités et délais de première réponse. Valeurs à confirmer par le propriétaire.
export const PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const SLA_HOURS: Readonly<Record<Priority, number>> = {
  critical: 4,
  high: 8,
  normal: 24,
  low: 72,
};

export type SlaState = 'ok' | 'warning' | 'breached';

/** Le délai s'arrête à la première réponse envoyée au client. */
export function slaState(
  priority: Priority,
  openedAt: number,
  answeredAt: number | null,
  now: number,
): { dueAt: number; state: SlaState } {
  const length = SLA_HOURS[priority] * 3_600_000;
  const dueAt = openedAt + length;
  const at = answeredAt ?? now;
  if (at > dueAt) return { dueAt, state: 'breached' };
  return { dueAt, state: answeredAt === null && dueAt - at < length / 4 ? 'warning' : 'ok' };
}
