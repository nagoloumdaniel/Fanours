import { SystemState, buttonClass, type SystemStateVariant } from '@fanours/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** État occupant une page, avec une sortie par lien. */
export function LinkState({
  variant,
  title,
  description,
  icon,
  href,
  label,
  headingLevel = 'h1',
}: {
  readonly variant: SystemStateVariant;
  readonly title: string;
  readonly description: string;
  readonly icon: ReactNode;
  readonly href: string;
  readonly label: string;
  readonly headingLevel?: 'h1' | 'h2';
}) {
  return (
    <SystemState
      variant={variant}
      title={title}
      description={description}
      icon={icon}
      headingLevel={headingLevel}
      action={
        <Link href={href} className={buttonClass('secondary')}>
          {label}
        </Link>
      }
    />
  );
}
