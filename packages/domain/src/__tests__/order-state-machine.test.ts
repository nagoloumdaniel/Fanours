import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  allowedTransitions,
  findTransition,
} from '../order-state-machine.js';

describe('machine à états des commandes', () => {
  it('couvre les 20 états du cahier des charges', () => {
    expect(ORDER_STATUSES).toHaveLength(20);
  });

  it('ne contient que des transitions issues d’états connus', () => {
    for (const transition of ORDER_TRANSITIONS) {
      expect(ORDER_STATUSES).toContain(transition.from);
      expect(ORDER_STATUSES).toContain(transition.to);
    }
  });

  it('interdit le passage direct de pending_payment à paid', () => {
    const targets = allowedTransitions('pending_payment', 'system').map((t) => t.to);
    expect(targets).not.toContain('paid');
  });

  it('réserve paid au système alimenté par le webhook', () => {
    const toPaid = ORDER_TRANSITIONS.filter((t) => t.to === 'paid');
    expect(toPaid).toHaveLength(1);
    expect(toPaid[0]?.from).toBe('payment_processing');
    expect(toPaid[0]?.roles).toEqual(['system']);
  });

  it('n’autorise le remboursement qu’après paid au minimum', () => {
    expect(allowedTransitions('draft', 'finance_manager')).toHaveLength(0);
    expect(findTransition('T27').from).toBe('paid');
  });

  it('limite les transitions avec retour de rang aux exceptions motivées', () => {
    const decreasing = ORDER_TRANSITIONS.filter((t) => t.allowsRankDecrease);
    expect(decreasing.map((t) => t.id)).toEqual(['T10', 'T31b', 'T32', 'T35', 'T36']);
  });

  it('remet à rembourser une commande dont le prestataire annule le remboursement', () => {
    for (const from of ['partially_refunded', 'refunded'] as const) {
      expect(allowedTransitions(from, 'system').map((t) => t.to)).toContain('refund_pending');
    }
  });

  it('n’annule une commande impayée que pour le client, le support et les commandes', () => {
    for (const from of ['pending_payment', 'payment_failed'] as const) {
      for (const role of ['customer', 'support_agent', 'order_manager'] as const) {
        expect(allowedTransitions(from, role).map((t) => t.to)).toContain('cancelled');
      }
    }
    expect(allowedTransitions('payment_processing', 'customer')).toHaveLength(0);
  });
});
