import type { Meta, StoryObj } from '@storybook/react-vite';
import { Heart, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  ButtonGroup,
  Checkbox,
  IconButton,
  Input,
  OtpInput,
  PasswordInput,
  Radio,
  Select,
  Switch,
  Textarea,
  ThemeToggle,
} from '../index.js';

const meta: Meta = { title: 'Contrôles' };
export default meta;

export const Boutons: StoryObj = {
  render: () => (
    <div className="flex flex-col gap-4">
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <ButtonGroup key={size} label={`Taille ${size}`}>
          <Button size={size} iconStart={<ShoppingBag className="size-4" />}>
            Ajouter au panier
          </Button>
          <Button size={size} variant="secondary">
            Demander un devis
          </Button>
          <Button size={size} variant="ghost">
            Voir les paliers
          </Button>
          <Button size={size} variant="danger">
            Supprimer
          </Button>
          <Button size={size} variant="link">
            Lire les conditions
          </Button>
        </ButtonGroup>
      ))}
      <ButtonGroup label="États">
        <Button loading>Envoyer la demande</Button>
        <Button disabled>Indisponible</Button>
        <IconButton label="Ajouter aux favoris" icon={<Heart className="size-5" />} />
        <ThemeToggle
          labels={{ light: 'Thème clair', dark: 'Thème sombre', auto: 'Thème automatique' }}
        />
      </ButtonGroup>
      <Button fullWidth size="lg">
        Passer au paiement
      </Button>
    </div>
  ),
};

function FieldsDemo() {
  const [text, setText] = useState('');
  const [country, setCountry] = useState('');
  const options = [
    { value: 'fr', label: 'France', group: 'Europe' },
    { value: 'be', label: 'Belgique', group: 'Europe' },
    { value: 'cm', label: 'Cameroun', group: 'Afrique' },
    { value: 'xx', label: 'Destination fermée', group: 'Afrique', disabled: true },
  ];
  return (
    <form className="flex max-w-md flex-col gap-4" onSubmit={(event) => event.preventDefault()}>
      <Input
        label="Raison sociale"
        placeholder="Ma Boutique SARL"
        value={text}
        onChange={setText}
        hint="Telle qu’elle figure sur vos factures."
        required
      />
      <Input
        label="Adresse e-mail"
        type="email"
        placeholder="nom@societe.com"
        value="nom@"
        onChange={() => undefined}
        error="Saisissez une adresse complète."
      />
      <Input
        label="Référence client"
        placeholder="CL-0000"
        value="CL-1042"
        onChange={() => undefined}
        readOnly
      />
      <PasswordInput
        label="Mot de passe"
        placeholder="12 caractères minimum"
        value={text}
        onChange={setText}
        showLabel="Afficher le mot de passe"
        hideLabel="Masquer le mot de passe"
      />
      <Select
        label="Pays de livraison"
        placeholder="Choisir un pays"
        emptyLabel="Aucun pays disponible"
        value={country}
        onChange={setCountry}
        options={options}
      />
      <Select
        label="Entrepôt"
        placeholder="Choisir un entrepôt"
        emptyLabel="Aucun entrepôt disponible"
        value=""
        onChange={() => undefined}
        options={[]}
        error="Ajoutez un entrepôt avant de continuer."
      />
      <Textarea
        label="Message"
        placeholder="Décrivez votre besoin"
        value={text}
        onChange={setText}
        disabled={false}
      />
      <Input
        label="Champ désactivé"
        placeholder="Indisponible"
        value=""
        onChange={setText}
        disabled
      />
    </form>
  );
}

export const Champs: StoryObj = { render: () => <FieldsDemo /> };

function ChoicesDemo() {
  const [checked, setChecked] = useState(true);
  const [term, setTerm] = useState('ddp');
  return (
    <div className="flex max-w-md flex-col gap-2">
      <Checkbox label="Recevoir les alertes de stock" checked={checked} onChange={setChecked} />
      <Checkbox
        label="Accepter les conditions de vente"
        checked={false}
        onChange={() => undefined}
        error="Cochez cette case pour commander."
      />
      <Checkbox label="Option indisponible" checked disabled onChange={() => undefined} />
      <Radio
        name="incoterm"
        label="DDP : taxes payées à la commande"
        checked={term === 'ddp'}
        onChange={() => setTerm('ddp')}
      />
      <Radio
        name="incoterm"
        label="DAP : taxes payées à la livraison"
        description="Le transporteur vous demandera le règlement."
        checked={term === 'dap'}
        onChange={() => setTerm('dap')}
      />
      <Switch label="Alertes par e-mail" checked={checked} onChange={setChecked} />
    </div>
  );
}

export const CasesEtInterrupteurs: StoryObj = { render: () => <ChoicesDemo /> };

function CodeDemo() {
  const [value, setValue] = useState('12');
  return (
    <div className="max-w-80">
      <OtpInput
        label="Code de vérification"
        value={value}
        onChange={setValue}
        digitLabel={(position, total) => `Chiffre ${position} sur ${total}`}
      />
    </div>
  );
}

export const CodeASixChiffres: StoryObj = { render: () => <CodeDemo /> };
