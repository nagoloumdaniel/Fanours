import { VerifyForm } from '@/components/auth/verify-form';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('auth.verify.title', { index: false });

export default function Page() {
  return <VerifyForm />;
}
