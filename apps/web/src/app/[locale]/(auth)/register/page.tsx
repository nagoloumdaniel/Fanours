import { RegisterForm } from '@/components/auth/register-form';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('auth.signup.title', { index: false });

export default function Page() {
  return <RegisterForm />;
}
