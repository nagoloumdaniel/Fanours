import { PRIVATE_SEGMENTS } from '@fanours/domain';

export { PRIVATE_SEGMENTS };

export const isPrivatePath = (pathname: string): boolean =>
  (PRIVATE_SEGMENTS as readonly string[]).includes(pathname.split('/')[2] ?? '');
