import { NotificationsPage } from '@/components/pages/notifications';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('notifications.title', { index: false });

export default function Page() {
  return <NotificationsPage />;
}
