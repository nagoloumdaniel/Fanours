import { ResetForm } from '@/components/auth/reset-form';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('auth.reset.title', { index: false });

export default function Page() {
  return <ResetForm />;
}
