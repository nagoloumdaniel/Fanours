/** États de suivi d'un envoi (cahier §12.2). */
export const SHIPMENT_STATUSES = [
  'label_created',
  'handed_over',
  'in_transit',
  'customs_hold',
  'action_required',
  'out_for_delivery',
  'delivered',
  'exception',
  'returned',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

const FINAL: readonly ShipmentStatus[] = ['delivered', 'returned'];

/**
 * Le fait le plus récent fait foi, quel que soit l'ordre d'arrivée des messages ;
 * « livré » et « retourné » ne régressent pas.
 */
export function shipmentStatus(
  events: readonly { readonly status: ShipmentStatus; readonly occurredAt: Date }[],
): ShipmentStatus {
  const sorted = [...events].sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      SHIPMENT_STATUSES.indexOf(a.status) - SHIPMENT_STATUSES.indexOf(b.status),
  );
  const newest = sorted.reverse();
  const last = newest.find((event) => FINAL.includes(event.status)) ?? newest[0];
  return last?.status ?? 'label_created';
}
