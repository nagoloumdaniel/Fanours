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
