import type { MessageKey } from '@fanours/i18n';
import {
  Barcode,
  Building2,
  ChartLine,
  FileText,
  Globe,
  History,
  Landmark,
  LifeBuoy,
  Newspaper,
  Percent,
  Route,
  Undo2,
  Users,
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
  { path: 'admin/analytics', label: 'kpi.nav', icon: ChartLine, permission: 'analytics:read' },
  { path: 'admin/commandes', label: 'bo.nav.orders', icon: ShoppingBag, permission: 'order:read' },
  {
    path: 'admin/support',
    label: 'bo.nav.support',
    icon: LifeBuoy,
    permission: 'support_ticket:read',
  },
  { path: 'admin/devis', label: 'bo.nav.quotes', icon: FileText, permission: 'order:read' },
  { path: 'admin/retours', label: 'bo.nav.aftersales', icon: Undo2, permission: 'order:read' },
  { path: 'admin/logistique', label: 'bo.nav.logistics', icon: Route, permission: 'order:read' },
  {
    path: 'admin/acheteurs',
    label: 'bo.nav.customers',
    icon: Users,
    permission: 'business_account:read',
  },
  {
    path: 'admin/finance',
    label: 'bo.nav.finance',
    icon: Landmark,
    permission: 'export_financial:read',
  },
  {
    path: 'admin/promotions',
    label: 'bo.nav.promotions',
    icon: Percent,
    permission: 'price_tier:read',
  },
  {
    path: 'admin/contenu',
    label: 'bo.nav.content',
    icon: Newspaper,
    permission: 'content_page:read',
  },
  { path: 'admin/pays', label: 'bo.nav.countries', icon: Globe, permission: 'country:read' },
  { path: 'admin/sh', label: 'bo.nav.hs', icon: Barcode, permission: 'customs_document:read' },
  { path: 'admin/journal', label: 'bo.nav.journal', icon: History, permission: 'audit_log:read' },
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
