import { describe, expect, it } from 'vitest';
import {
  FOUR_EYES,
  PERMISSIONS,
  ROLES,
  type Action,
  type Resource,
  type Role,
  APPROVAL_PERMISSIONS,
  approversFor,
} from '../index.js';

describe('matrice RBAC', () => {
  it('declare les 9 roles', () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual([...ROLES].sort());
  });

  it('refuse par defaut', () => {
    expect(PERMISSIONS.analyst_readonly?.refund).toBeUndefined();
  });

  it('n exige le double controle que sur des permissions accordees', () => {
    for (const entry of Object.keys(FOUR_EYES)) {
      const [role, resource, action] = entry.split(':') as [Role, Resource, Action];
      expect(PERMISSIONS[role]?.[resource], entry).toContain(action);
    }
  });

  it('donne a chaque cas des approbateurs qui ont le droit approve', () => {
    for (const [entry, approvers] of Object.entries(FOUR_EYES)) {
      const resource = entry.split(':')[1] as Resource;
      expect(approvers.length, entry).toBeGreaterThan(0);
      for (const approver of approvers) {
        expect(PERMISSIONS[approver]?.[resource], `${entry} -> ${approver}`).toContain('approve');
      }
    }
  });

  it.each([
    'super_admin:price_tier:create',
    'super_admin:price_tier:delete',
    'catalog_manager:price_tier:create',
    'super_admin:admin_role:update',
  ])('soumet %s au double controle', (entry) => {
    expect(Object.keys(FOUR_EYES)).toContain(entry);
  });

  it('ne se modifie pas a l execution', () => {
    const anyFourEyes = FOUR_EYES as unknown as Record<string, string[]>;
    expect(() => delete anyFourEyes['finance_manager:refund:refund']).toThrow(TypeError);
    expect(() => anyFourEyes['finance_manager:refund:refund']!.push('support_agent')).toThrow(
      TypeError,
    );
    const actions = PERMISSIONS.support_agent!.order as string[];
    expect(() => actions.push('delete')).toThrow(TypeError);
  });

  it('limite les pieces B2B et le remboursement', () => {
    for (const role of ['catalog_manager', 'order_manager', 'support_agent'] as const) {
      expect(PERMISSIONS[role]?.business_document, role).toBeUndefined();
    }
    expect(PERMISSIONS.support_agent?.refund).toEqual(['read']);
  });
});

describe('double contrôle : types de demande', () => {
  it('couvre chaque permission à quatre yeux par un seul type', () => {
    const covered: string[] = Object.values(APPROVAL_PERMISSIONS).flat();
    expect(new Set(covered).size).toBe(covered.length);
    for (const key of Object.keys(FOUR_EYES)) {
      expect(covered).toContain(key.slice(key.indexOf(':') + 1));
    }
  });

  it('donne les approbateurs selon le rôle du demandeur', () => {
    expect(approversFor(['finance_manager'], 'refund')).toContain('finance_manager');
    expect(approversFor(['support_agent'], 'refund')).toEqual([]);
    expect(approversFor([], 'refund')).toEqual([]);
  });
});
