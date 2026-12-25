import { describe, expect, it } from 'vitest';
import { FOUR_EYES, PERMISSIONS, ROLES, type Action, type Resource, type Role } from '../index.js';

describe('matrice RBAC', () => {
  it('declare les 9 roles', () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual([...ROLES].sort());
  });

  it('refuse par defaut', () => {
    expect(PERMISSIONS.analyst_readonly?.refund).toBeUndefined();
  });

  it('n exige le double controle que sur des permissions accordees', () => {
    for (const entry of FOUR_EYES) {
      const [role, resource, action] = entry.split(':') as [Role, Resource, Action];
      expect(PERMISSIONS[role]?.[resource], entry).toContain(action);
    }
  });
});
