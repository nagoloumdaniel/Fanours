import type { ReactNode } from 'react';

/** Titre d'écran : un seul `h1`, suivi de ce qui l'accompagne. */
export function PageTitle({
  title,
  children,
}: {
  readonly title: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2">
      <h1 className="m-0 text-3xl break-words">{title}</h1>
      {children}
    </header>
  );
}
