'use client';

import { Cookie } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from './Button.js';

export type ConsentChoice = 'accepted' | 'refused';

const STORAGE_KEY = 'fanours.consent';
const REOPEN_EVENT = 'fanours:consent-reopen';

export function getConsent(): ConsentChoice | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'accepted' || value === 'refused' ? value : null;
  } catch {
    return null;
  }
}

/** Rouvre le bandeau (lien « Préférences de cookies » du pied de page). */
export function openConsentBanner(): void {
  window.dispatchEvent(new Event(REOPEN_EVENT));
}

export interface ConsentBannerProps {
  readonly title: string;
  readonly message: string;
  readonly acceptLabel: string;
  readonly refuseLabel: string;
  readonly onChoice: (choice: ConsentChoice) => void;
  readonly customizeLabel?: string;
  readonly onCustomize?: () => void;
  readonly policyLink?: ReactNode;
}

export function ConsentBanner({
  title,
  message,
  acceptLabel,
  refuseLabel,
  onChoice,
  customizeLabel,
  onCustomize,
  policyLink,
}: ConsentBannerProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(getConsent() === null);
    const reopen = () => setVisible(true);
    window.addEventListener(REOPEN_EVENT, reopen);
    return () => window.removeEventListener(REOPEN_EVENT, reopen);
  }, []);

  if (!visible) return null;

  const choose = (choice: ConsentChoice) => {
    try {
      localStorage.setItem(STORAGE_KEY, choice);
    } catch {
      // Stockage indisponible : le bandeau reviendra à la prochaine visite.
    }
    setVisible(false);
    onChoice(choice);
  };

  return (
    <div
      role="region"
      aria-label={title}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-(--z-banner) p-3 sm:p-6"
    >
      <div className="pop-in pointer-events-auto mx-auto flex max-h-[70dvh] max-w-3xl flex-col gap-4 overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-lg">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-md bg-accent"
          >
            <Cookie className="size-6" />
          </span>
          <div className="min-w-0">
            <h2 className="m-0 text-base">{title}</h2>
            <p className="m-0 mt-1 text-sm text-muted">
              {message} {policyLink}
            </p>
          </div>
        </div>
        {/* Refuser et accepter ont le même poids visuel. */}
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          {onCustomize && customizeLabel && (
            <Button variant="ghost" onClick={onCustomize}>
              {customizeLabel}
            </Button>
          )}
          <Button variant="secondary" onClick={() => choose('refused')}>
            {refuseLabel}
          </Button>
          <Button variant="secondary" onClick={() => choose('accepted')}>
            {acceptLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
