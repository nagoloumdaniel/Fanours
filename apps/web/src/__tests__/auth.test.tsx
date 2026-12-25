import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LoginForm } from '../components/auth/login-form';
import { RegisterForm } from '../components/auth/register-form';
import { ResetForm } from '../components/auth/reset-form';
import { VerifyForm } from '../components/auth/verify-form';
import { expectNoViolations, renderIn, stubApi } from './render';
import { push } from './setup';

const TOKEN = 'jeton-de-test-assez-long-0123456789';
const PASSWORD = 'un mot de passe solide';
const submit = (name: string) => userEvent.click(screen.getByRole('button', { name }));

async function fillLogin() {
  await userEvent.type(screen.getByLabelText('Adresse e-mail'), 'a@exemple.fr');
  await userEvent.type(screen.getByLabelText('Mot de passe'), PASSWORD);
  await submit('Se connecter');
}

describe('connexion', () => {
  it('refuse un formulaire vide sans appeler l API', async () => {
    const calls = stubApi(200, {});
    const { container } = renderIn(<LoginForm />);
    await submit('Se connecter');
    expect(screen.getByText('Saisissez une adresse e-mail valide.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    await expectNoViolations(container);
  });

  it('ouvre l etape du second facteur quand l API la demande', async () => {
    stubApi(200, { data: { state: 'mfa_required', csrfToken: 'x' } });
    renderIn(<LoginForm />);
    await fillLogin();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/fr/mfa'));
  });

  it('affiche le message traduit d un refus, rien d autre', async () => {
    stubApi(401, { error: { code: 'invalid_credentials', correlationId: 'abc' } });
    renderIn(<LoginForm />);
    await fillLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Adresse e-mail ou mot de passe incorrect, ou adresse non confirmée.',
    );
    expect(document.body).not.toHaveTextContent('invalid_credentials');
  });

  it('signale un service injoignable', async () => {
    stubApi(500, 'pas du JSON');
    renderIn(<LoginForm />);
    await fillLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent('Connexion au service impossible');
  });
});

describe('inscription', () => {
  it('exige douze caracteres puis envoie la langue de la page', async () => {
    const calls = stubApi(202, { data: { status: 'verification_sent' } });
    renderIn(<RegisterForm />, 'en');
    await userEvent.type(screen.getByLabelText('Email address'), 'a@exemple.fr');
    await userEvent.type(screen.getByLabelText('New password'), 'court');
    await submit('Create my account');
    expect(screen.getByText('Use at least 12 characters.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('New password'), ' mais assez long');
    await submit('Create my account');
    expect(await screen.findByText('Check your inbox')).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({
      email: 'a@exemple.fr',
      password: 'court mais assez long',
      locale: 'en',
    });
  });
});

describe('liens d e-mail', () => {
  it('retire le jeton de l adresse et l envoie avec le mot de passe', async () => {
    window.history.replaceState(null, '', `/fr/verify-email#token=${TOKEN}`);
    const calls = stubApi(200, { data: { status: 'verified' } });
    renderIn(<VerifyForm />);
    expect(window.location.hash).toBe('');
    await userEvent.type(screen.getByLabelText('Mot de passe'), PASSWORD);
    await submit('Confirmer mon adresse');
    expect(await screen.findByText('Adresse confirmée')).toBeInTheDocument();
    expect(calls[0]).toEqual({
      path: '/api/v1/auth/verify-email',
      body: { token: TOKEN, password: PASSWORD },
    });
  });

  it('propose le code a six cases sans jeton', async () => {
    const { container } = renderIn(<VerifyForm />);
    expect(screen.getAllByRole('textbox', { name: /Chiffre/ })).toHaveLength(6);
    await expectNoViolations(container);
  });

  it('sans jeton, la reinitialisation renvoie vers une nouvelle demande', () => {
    renderIn(<ResetForm />);
    expect(screen.getByRole('link', { name: 'Demander un nouveau lien' })).toHaveAttribute(
      'href',
      '/fr/forgot-password',
    );
  });
});
