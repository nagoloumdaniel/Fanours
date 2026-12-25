import { MfaChallenge } from '@/components/auth/mfa-challenge';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('mfa.title', { index: false });

export default function Page() {
  return <MfaChallenge />;
}
