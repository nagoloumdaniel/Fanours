'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { Staff } from '@/lib/admin';

const StaffContext = createContext<Staff | null>(null);

export function StaffProvider({
  staff,
  children,
}: {
  readonly staff: Staff;
  readonly children: ReactNode;
}) {
  return <StaffContext.Provider value={staff}>{children}</StaffContext.Provider>;
}

export function useStaff() {
  const staff = useContext(StaffContext);
  if (!staff) throw new Error('StaffProvider manquant.');
  return {
    ...staff,
    can: (permission: string) => staff.permissions.includes(permission),
    hasRole: (...roles: readonly string[]) => roles.some((role) => staff.roles.includes(role)),
  };
}
