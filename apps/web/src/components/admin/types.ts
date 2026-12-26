import type { OrderStatus, ShipmentStatus } from '@fanours/domain';

export interface BoardRow {
  readonly orderId: string;
  readonly number: string;
  readonly status: OrderStatus;
  readonly country: string;
  readonly createdAt: string;
  readonly trackingNumber: string | null;
  readonly shipmentStatus: ShipmentStatus | null;
}

export interface Alert {
  readonly id: string;
  readonly ruleKey: string;
  readonly countryCode: string;
  readonly kind: 'expired_rule' | 'review_due';
  readonly severity: 'warning' | 'blocker';
  readonly status: 'open' | 'in_progress';
  readonly createdAt: string;
}

export type BusinessStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface AccountRow {
  readonly id: string;
  readonly legalName: string;
  readonly country: string;
  readonly status: BusinessStatus;
  readonly infoRequested: boolean;
  readonly updatedAt: string;
}

export interface Approval<Change> {
  readonly id: string;
  readonly status: string;
  readonly requestedBy: string;
  readonly change: Change;
}

export interface AccountChange {
  readonly businessAccountId: string;
  readonly priceGroup: string | null;
  readonly note: string;
}

export interface RuleChange {
  readonly action: 'create_rule' | 'add_version' | 'retire_rule';
  readonly key?: string;
  readonly ruleId?: string;
  readonly countryCode?: string;
  readonly version?: {
    readonly sourceTitle: string;
    readonly sourceAuthority: string;
    readonly sourceUrl: string;
    readonly rateBps: number | null;
  };
}
