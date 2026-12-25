'use client';

import { useI18n } from '@fanours/i18n';
import { useEffect, useMemo, useState } from 'react';
import { api } from './api';

/** Codes connus d'Intl qui ne désignent pas un pays de livraison. */
const NOT_A_COUNTRY = new Set(
  'EU EZ UN QO XA XB ZZ AC CP DG EA IC TA AN BU CS DD FX NT SU TP YD YU ZR'.split(' '),
);
/** Attribué à aucun pays : le jeu de démonstration local s'en sert. */
export const DEMO_COUNTRY = 'ZZ';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

// Une seule lecture pour toute la page, quel que soit le nombre de listes et d'adresses.
let known: Promise<readonly string[]> | undefined;
const readKnown = () =>
  (known ??= api<{ countries: string[] }>('checkout/countries').then(
    (found) => found.countries,
    () => {
      known = undefined;
      return [];
    },
  ));

export function useCountries() {
  const { locale, t } = useI18n();
  const [extra, setExtra] = useState<readonly string[]>([]);
  useEffect(() => {
    let active = true;
    void readKnown().then((codes) => active && setExtra(codes));
    return () => {
      active = false;
    };
  }, []);

  return useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: 'region', fallback: 'none' });
    const iso = LETTERS.flatMap((a) => LETTERS.map((b) => a + b)).filter(
      // Un code retiré est remplacé par son successeur : il ne se désigne plus lui-même.
      (code) =>
        !NOT_A_COUNTRY.has(code) &&
        names.of(code) !== undefined &&
        Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`,
    );
    const name = (code: string) =>
      code === DEMO_COUNTRY ? t('country.demo') : (names.of(code) ?? code);
    const collator = new Intl.Collator(locale);
    const options = [...new Set([...iso, ...extra])]
      .map((code) => ({ value: code, label: name(code) }))
      .sort((a, b) => collator.compare(a.label, b.label));
    return { options, name };
  }, [extra, locale, t]);
}
