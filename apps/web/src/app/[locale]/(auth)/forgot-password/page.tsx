import { ForgotForm } from '@/components/auth/forgot-form';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('auth.forgot.title', { index: false });

export default function Page() {
  return <ForgotForm />;
}
