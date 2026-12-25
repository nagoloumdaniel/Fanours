import { LoginForm } from '@/components/auth/login-form';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('auth.signin.title', { index: false });

export default function Page() {
  return <LoginForm />;
}
