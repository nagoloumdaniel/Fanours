import type { Meta, StoryObj } from '@storybook/react-vite';
import { CircleAlert, Clock, Inbox, Loader, Lock, PackageX, WifiOff } from 'lucide-react';
import { useState } from 'react';
import {
  BottomSheet,
  Button,
  ButtonGroup,
  ConfirmDialog,
  confirmDialog,
  ConsentBanner,
  Dialog,
  ErrorBoundary,
  LoadError,
  notify,
  NotifyProvider,
  openConsentBanner,
  Select,
  SYSTEM_STATE_VARIANTS,
  SystemState,
  type SystemStateVariant,
} from '../index.js';

const meta: Meta = { title: 'Retours' };
export default meta;

const LABELS = {
  region: 'Notifications',
  close: 'Fermer',
  confirm: 'Confirmer',
  cancel: 'Annuler',
  processing: 'Traitement en cours',
};

export const Notifications: StoryObj = {
  render: () => (
    <NotifyProvider labels={LABELS}>
      <ButtonGroup label="Déclencher une notification">
        <Button onClick={() => notify.success('Profil enregistré', 'Vos changements sont actifs.')}>
          Succès
        </Button>
        <Button variant="secondary" onClick={() => notify.info('Devis en préparation')}>
          Information
        </Button>
        <Button
          variant="secondary"
          onClick={() => notify.warning('Stock bas', '12 unités restantes.')}
        >
          Attention
        </Button>
        <Button
          variant="danger"
          onClick={() => notify.error('Paiement refusé', 'Essayez une autre carte.')}
        >
          Erreur
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            void confirmDialog({
              title: 'Vider le panier',
              message: 'Les articles seront retirés.',
              confirmLabel: 'Vider le panier',
            }).then((ok) => (ok ? notify.success('Panier vidé') : undefined))
          }
        >
          Demander une confirmation
        </Button>
      </ButtonGroup>
    </NotifyProvider>
  ),
};

function DialogsDemo() {
  const [open, setOpen] = useState<'dialog' | 'sheet' | 'delete' | null>(null);
  const [value, setValue] = useState('');
  const close = () => setOpen(null);
  return (
    <ButtonGroup label="Surcouches">
      <Button onClick={() => setOpen('dialog')}>Ouvrir la modale</Button>
      <Button variant="secondary" onClick={() => setOpen('sheet')}>
        Ouvrir la feuille basse
      </Button>
      <Button variant="danger" onClick={() => setOpen('delete')}>
        Supprimer l’adresse
      </Button>
      <Dialog
        open={open === 'dialog'}
        onClose={close}
        title="Choisir un pays"
        description="Les frais sont recalculés pour ce pays."
        closeLabel="Fermer"
      >
        <Select
          label="Pays"
          placeholder="Choisir un pays"
          emptyLabel="Aucun pays"
          value={value}
          onChange={setValue}
          options={[
            { value: 'fr', label: 'France' },
            { value: 'cm', label: 'Cameroun' },
          ]}
        />
      </Dialog>
      <BottomSheet open={open === 'sheet'} onClose={close} title="Filtres" closeLabel="Fermer">
        <Button fullWidth onClick={close}>
          Appliquer les filtres
        </Button>
      </BottomSheet>
      <ConfirmDialog
        open={open === 'delete'}
        title="Supprimer l’adresse"
        description="Cette action est définitive."
        itemName="Entrepôt d’exemple, Douala"
        confirmLabel="Supprimer l’adresse"
        cancelLabel="Annuler"
        closeLabel="Fermer"
        processingLabel="Suppression en cours"
        errorMessage="La suppression a échoué. Réessayez."
        onCancel={close}
        onConfirm={() => new Promise<void>((resolve) => setTimeout(resolve, 1200)).then(close)}
      />
    </ButtonGroup>
  );
}

export const Modales: StoryObj = { render: () => <DialogsDemo /> };

const STATES: Record<SystemStateVariant, readonly [string, typeof Inbox]> = {
  loading: ['Chargement en cours', Loader],
  empty: ['Aucune commande', Inbox],
  error: ['Chargement impossible', CircleAlert],
  forbidden: ['Accès réservé', Lock],
  'session-expired': ['Session expirée', Clock],
  offline: ['Connexion perdue', WifiOff],
  unavailable: ['Service indisponible', CircleAlert],
  'stock-conflict': ['Le stock a changé', PackageX],
  'invalid-quantity': ['Quantité non valide', CircleAlert],
  'payment-pending': ['Paiement en attente', Clock],
  'provider-interrupted': ['Paiement interrompu', CircleAlert],
  'payment-refused': ['Paiement refusé', CircleAlert],
};

export const EtatsSysteme: StoryObj = {
  render: () => (
    <div className="grid gap-3 md:grid-cols-2">
      {SYSTEM_STATE_VARIANTS.map((variant) => {
        const [title, Icon] = STATES[variant];
        return (
          <SystemState
            key={variant}
            variant={variant}
            title={title}
            description="Texte d’exemple : ce qui se passe et comment continuer."
            icon={<Icon className="size-6" />}
            actionLabel="Réessayer"
            onAction={() => undefined}
            reference="EX-7F3K"
            referenceLabel="Référence"
          />
        );
      })}
    </div>
  ),
};

function Broken(): never {
  throw new Error('détail jamais affiché');
}

export const ErreursDeChargement: StoryObj = {
  render: () => (
    <div className="flex flex-col gap-4">
      <LoadError
        title="Le catalogue ne s’affiche pas"
        description="Vérifiez votre connexion."
        retryLabel="Recharger le catalogue"
        onRetry={() => undefined}
      />
      <ErrorBoundary title="Une erreur est survenue" retryLabel="Réessayer">
        <Broken />
      </ErrorBoundary>
    </div>
  ),
};

export const Consentement: StoryObj = {
  render: () => (
    <>
      <Button variant="secondary" onClick={openConsentBanner}>
        Préférences de cookies
      </Button>
      <ConsentBanner
        title="Vos cookies"
        message="Les cookies nécessaires font fonctionner le panier. Les autres attendent votre accord."
        acceptLabel="Tout accepter"
        refuseLabel="Tout refuser"
        customizeLabel="Personnaliser"
        onCustomize={() => undefined}
        onChoice={() => undefined}
        policyLink={<a href="#cookies">Politique de cookies</a>}
      />
    </>
  ),
};
