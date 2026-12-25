import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from '../components/Button.js';
import { Checkbox, Radio, Switch } from '../components/Choice.js';
import { Input, PasswordInput, Textarea } from '../components/Field.js';
import { Select } from '../components/Select.js';
import { expectNoViolations } from './axe.js';

const OPTIONS = [
  { value: 'cm', label: 'Cameroun' },
  { value: 'fr', label: 'France', disabled: true },
  { value: 'sn', label: 'Sénégal' },
];

function CountrySelect({ onChange }: { readonly onChange: (value: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <Select
      label="Pays"
      placeholder="Choisir un pays"
      emptyLabel="Aucun pays"
      name="country"
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('Button', () => {
  it('est de type button par défaut et appelle onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Commander</Button>);
    const button = screen.getByRole('button', { name: 'Commander' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('garde son nom, passe en aria-busy et se désactive pendant le chargement', () => {
    render(<Button loading>Envoyer la demande</Button>);
    const button = screen.getByRole('button', { name: 'Envoyer la demande' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
  });

  it('donne un nom accessible à IconButton', () => {
    render(<IconButton label="Ouvrir le panier" icon={<svg />} />);
    expect(screen.getByRole('button', { name: 'Ouvrir le panier' })).toBeInTheDocument();
  });
});

describe('champs', () => {
  it("lie le libellé, l'aide et l'erreur au champ", async () => {
    render(
      <Input
        label="Adresse e-mail"
        placeholder="nom@societe.com"
        value="x"
        onChange={() => undefined}
        hint="Adresse professionnelle"
        error="Format invalide"
        required
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Adresse e-mail' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Adresse professionnelle Format invalide');
    expect(screen.getByRole('alert')).toHaveTextContent('Format invalide');
    await expectNoViolations();
  });

  it('affiche puis masque le mot de passe', async () => {
    render(
      <PasswordInput
        label="Mot de passe"
        placeholder="12 caractères minimum"
        value="secret"
        onChange={() => undefined}
        showLabel="Afficher le mot de passe"
        hideLabel="Masquer le mot de passe"
      />,
    );
    const input = screen.getByLabelText('Mot de passe');
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Afficher le mot de passe' }));
    expect(input).toHaveAttribute('type', 'text');
    await userEvent.click(screen.getByRole('button', { name: 'Masquer le mot de passe' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('transmet la saisie du Textarea', async () => {
    const onChange = vi.fn();
    render(<Textarea label="Message" placeholder="Votre besoin" value="" onChange={onChange} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'a');
    expect(onChange).toHaveBeenCalledWith('a');
  });

  it('coche, sélectionne et bascule au clavier', async () => {
    const onCheck = vi.fn();
    const onRadio = vi.fn();
    const onSwitch = vi.fn();
    render(
      <>
        <Checkbox label="Accepter" checked={false} onChange={onCheck} description="Détail" />
        <Radio label="DDP" name="incoterm" checked={false} onChange={onRadio} />
        <Switch label="Alertes" checked={false} onChange={onSwitch} />
      </>,
    );
    await userEvent.tab();
    await userEvent.keyboard(' ');
    await userEvent.tab();
    await userEvent.keyboard(' ');
    await userEvent.tab();
    await userEvent.keyboard(' ');
    expect(onCheck).toHaveBeenCalledWith(true);
    expect(onRadio).toHaveBeenCalledWith(true);
    expect(onSwitch).toHaveBeenCalledWith(true);
    await expectNoViolations();
  });
});

describe('Select', () => {
  it('montre le texte d’invite tant que rien n’est choisi', async () => {
    render(<CountrySelect onChange={() => undefined} />);
    expect(screen.getByRole('combobox', { name: 'Pays' })).toHaveTextContent('Choisir un pays');
    await expectNoViolations();
  });

  it('se pilote au clavier et saute les options désactivées', async () => {
    const onChange = vi.fn();
    render(<CountrySelect onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Pays' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await expectNoViolations();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('sn');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveTextContent('Sénégal');
  });

  it('ferme avec Échap sans choisir et cherche à la frappe', async () => {
    const onChange = vi.fn();
    render(<CountrySelect onChange={onChange} />);
    screen.getByRole('combobox').focus();
    await userEvent.keyboard('{Enter}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.keyboard('s{Enter}');
    expect(onChange).toHaveBeenCalledWith('sn');
  });

  it('choisit à la souris et ignore une option désactivée', async () => {
    const onChange = vi.fn();
    render(<CountrySelect onChange={onChange} />);
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'France' }));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('option', { name: 'Cameroun' }));
    expect(onChange).toHaveBeenCalledWith('cm');
  });
});
