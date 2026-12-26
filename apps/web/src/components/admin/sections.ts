import type { MessageKey } from '@fanours/i18n';
import {
  Building2,
  GalleryHorizontal,
  Package,
  Tags,
  Warehouse,
  ScrollText,
  ShoppingBag,
  TriangleAlert,
  Truck,
  type LucideIcon,
} from 'lucide-react';

export interface AdminSection {
  readonly path: string;
  readonly label: MessageKey;
  readonly icon: LucideIcon;
  readonly permission: string;
}

/** Une section de plus = une ligne ici et sa page : le menu et l'accueil suivent. */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { path: 'admin/commandes', label: 'bo.nav.orders', icon: ShoppingBag, permission: 'order:read' },
  { path: 'admin/catalogue', label: 'bo.nav.products', icon: Package, permission: 'product:read' },
  { path: 'admin/categories', label: 'bo.nav.categories', icon: Tags, permission: 'product:read' },
  {
    path: 'admin/carrousel',
    label: 'bo.nav.slides',
    icon: GalleryHorizontal,
    permission: 'product:read',
  },
  { path: 'admin/stock', label: 'bo.nav.stock', icon: Warehouse, permission: 'stock:read' },
  {
    path: 'admin/expeditions',
    label: 'admin.nav.shipments',
    icon: Truck,
    permission: 'order:read',
  },
  {
    path: 'admin/douane/regles',
    label: 'admin.nav.rules',
    icon: ScrollText,
    permission: 'customs_rule:read',
  },
  {
    path: 'admin/douane/alertes',
    label: 'admin.nav.alerts',
    icon: TriangleAlert,
    permission: 'customs_rule:read',
  },
  {
    path: 'admin/clients',
    label: 'admin.nav.accounts',
    icon: Building2,
    permission: 'business_account:read',
  },
];
