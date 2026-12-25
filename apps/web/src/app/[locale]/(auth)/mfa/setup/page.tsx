import { MfaSetup } from '@/components/auth/mfa-setup';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('mfa.setup.title', { index: false });

export default function Page() {
  return <MfaSetup />;
}
