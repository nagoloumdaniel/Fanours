import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { createElement, type AnchorHTMLAttributes } from 'react';
import { afterEach, vi } from 'vitest';

export const push = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/fr/catalogue',
  useRouter: () => ({ push, replace: push }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement('a', props),
}));

afterEach(() => {
  cleanup();
  push.mockClear();
  vi.unstubAllGlobals();
  if (typeof window !== 'undefined') window.history.replaceState(null, '', '/');
});
