import { DashboardPage } from '@/components/admin/dashboard';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.title', { index: false });

export default function Page() {
  return <DashboardPage />;
}
