import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES, OPTIONAL_NOTIFICATIONS, TRIGGERS } from '../notifications.js';

describe('catalogue des notifications', () => {
  it('couvre les quinze événements du cahier §14.2', () => {
    const events = new Set(Object.values(TRIGGERS).map((t) => t.event));
    expect([...events].sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it('ne laisse couper ni le transactionnel, ni la sécurité, ni les alertes internes', () => {
    expect(OPTIONAL_NOTIFICATIONS).toEqual(['order_expired', 'shipment_updated']);
    expect(NOTIFICATION_TYPES).not.toContain('password_changed');
  });
});
