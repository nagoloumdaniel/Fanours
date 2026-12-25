import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsentBanner, openConsentBanner } from '../components/ConsentBanner.js';
import { BottomSheet, ConfirmDialog, Dialog } from '../components/Dialog.js';
import { confirmDialog, notify, NotifyProvider, resetFeedback } from '../components/Notify.js';
import { expectNoViolations } from './axe.js';

function Opener({ onClose }: { readonly onClose: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Ouvrir
      </button>
      <Dialog
        open={open}
        title="Adresse"
        closeLabel="Fermer"
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      >
        <button type="button">Dernier</button>
      </Dialog>
    </>
  );
}

const LABELS = {
  close: 'Fermer',
  confirm: 'Confirmer',
  cancel: 'Annuler',
  processing: 'Traitement en cours',
  region: 'Notifications',
};

describe('Dialog', () => {
  it('piège le focus, ferme avec Échap et rend le focus', async () => {
    const onClose = vi.fn();
    render(<Opener onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    const dialog = screen.getByRole('dialog', { name: 'Adresse' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const close = screen.getByRole('button', { name: 'Fermer' });
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Dernier' })).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    await expectNoViolations();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Ouvrir' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
  });

  it('BottomSheet expose aussi un dialogue', () => {
    render(
      <BottomSheet open title="Filtres" closeLabel="Fermer" onClose={() => undefined}>
        <p>Contenu</p>
      </BottomSheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Filtres' })).toBeInTheDocument();
  });

  it('ConfirmDialog bloque la fermeture pendant le travail et affiche l’échec', async () => {
    let fail: (reason: Error) => void = () => undefined;
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Supprimer l’adresse"
        itemName="Entrepôt de Douala"
        confirmLabel="Supprimer l’adresse"
        cancelLabel="Annuler"
        closeLabel="Fermer"
        processingLabel="Suppression en cours"
        errorMessage="La suppression a échoué"
        onCancel={onCancel}
        onConfirm={() => new Promise<void>((_, reject) => (fail = reject))}
      />,
    );
    expect(screen.getByRole('button', { name: 'Annuler' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Supprimer l’adresse' }));
    expect(screen.getByRole('button', { name: 'Suppression en cours' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => {
      fail(new Error('réseau'));
      await Promise.resolve();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('La suppression a échoué');
    expect(screen.queryByText('réseau')).toBeNull();
  });
});

describe('NotifyProvider', () => {
  afterEach(() => {
    resetFeedback();
    vi.useRealTimers();
  });

  it('affiche un toast depuis l’extérieur de React puis le retire', () => {
    vi.useFakeTimers();
    render(<NotifyProvider labels={LABELS}>page</NotifyProvider>);
    act(() => void notify.success('Enregistré', 'Profil mis à jour'));
    expect(screen.getByText('Profil mis à jour')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(4600));
    expect(screen.queryByText('Profil mis à jour')).toBeNull();
  });

  it('annonce une erreur en alerte et se ferme au bouton', async () => {
    render(<NotifyProvider labels={LABELS}>page</NotifyProvider>);
    act(() => void notify.error('Paiement refusé'));
    expect(screen.getByRole('alert')).toHaveTextContent('Paiement refusé');
    await expectNoViolations();
    await userEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByText('Paiement refusé')).toBeNull();
  });

  it('résout confirmDialog et annule la demande précédente', async () => {
    render(<NotifyProvider labels={LABELS}>page</NotifyProvider>);
    let first: Promise<boolean> | undefined;
    let second: Promise<boolean> | undefined;
    act(() => {
      first = confirmDialog({ title: 'Un' });
      second = confirmDialog({ title: 'Deux' });
    });
    await expect(first).resolves.toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    await expect(second).resolves.toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ConsentBanner', () => {
  const banner = (onChoice: (choice: string) => void) => (
    <ConsentBanner
      title="Cookies"
      message="Nous utilisons des cookies."
      acceptLabel="Tout accepter"
      refuseLabel="Tout refuser"
      onChoice={onChoice}
    />
  );

  it('mémorise le choix, ne réapparaît pas, puis se rouvre à la demande', async () => {
    const onChoice = vi.fn();
    const { unmount } = render(banner(onChoice));
    await expectNoViolations();
    await userEvent.click(screen.getByRole('button', { name: 'Tout refuser' }));
    expect(onChoice).toHaveBeenCalledWith('refused');
    expect(screen.queryByRole('region', { name: 'Cookies' })).toBeNull();
    unmount();
    render(banner(onChoice));
    expect(screen.queryByRole('region', { name: 'Cookies' })).toBeNull();
    act(() => openConsentBanner());
    expect(screen.getByRole('region', { name: 'Cookies' })).toBeInTheDocument();
  });
});
