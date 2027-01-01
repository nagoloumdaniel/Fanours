import { DICTIONARIES } from '@fanours/i18n';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LocaleSwitcher } from '../components/layout/preferences';
import { SiteShell } from '../components/layout/site-shell';
import { HomePage } from '../components/pages/home';
import { pathFor, switchLocale } from '../lib/locale';
import { expectNoViolations, renderIn } from './render';

describe('accueil', () => {
  it('affiche un seul H1 et les quatre arguments', () => {
    render(<HomePage locale="fr-FR" />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    for (const name of ['moq', 'customs', 'quality', 'incoterms'] as const) {
      expect(
        screen.getByText(DICTIONARIES['fr-FR'][`home.benefits.${name}.title`]),
      ).toBeInTheDocument();
    }
  });

  it('mene au catalogue dans la langue de la page', () => {
    render(<HomePage locale="zh-CN" />);
    expect(
      screen.getByRole('link', { name: DICTIONARIES['zh-CN']['home.cta.catalog'] }),
    ).toHaveAttribute('href', '/zh-cn/catalogue');
  });
});

describe('accueil sans produit', () => {
  it('annonce le catalogue en préparation et propose d abord le compte', () => {
    render(<HomePage locale="fr-FR" categories={[]} featured={[]} />);
    expect(
      screen.getByRole('heading', { name: DICTIONARIES['fr-FR']['catalog.empty.title'] }),
    ).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveTextContent(DICTIONARIES['fr-FR']['home.account.cta']);
  });
});

describe('coquille', () => {
  it('garde la page en changeant de langue', () => {
    renderIn(<LocaleSwitcher />);
    expect(screen.getByRole('link', { name: 'EN, English' })).toHaveAttribute(
      'href',
      '/en/catalogue',
    );
    expect(screen.getByRole('link', { name: '中文, 简体中文' })).toHaveAttribute(
      'href',
      '/zh-cn/catalogue',
    );
    expect(switchLocale('/en/mfa/setup', 'fr-FR')).toBe('/fr/mfa/setup');
    expect(pathFor('en')).toBe('/en');
  });

  it('propose quatre onglets en nav basse, sans violation d accessibilite', async () => {
    const { container } = renderIn(<SiteShell>contenu</SiteShell>);
    // Même nom : la CSS n'en montre jamais qu'une, mais jsdom ignore la CSS.
    const [header, bottom] = screen.getAllByRole('navigation', {
      name: DICTIONARIES['fr-FR']['nav.menu'],
    });
    expect(bottom!.querySelectorAll('a')).toHaveLength(4);
    header!.remove();
    await expectNoViolations(container);
  });
});
