import { IntlMessageFormat } from 'intl-messageformat';
import type { Locale } from './locales.js';
import { en } from './messages/en.js';
import { frFR, type MessageKey, type Messages } from './messages/fr-FR.js';
import { zhCN } from './messages/zh-CN.js';

export const DICTIONARIES: Readonly<Record<Locale, Messages>> = {
  'fr-FR': frFR,
  en,
  'zh-CN': zhCN,
};

export type MessageValues = Readonly<Record<string, string | number>>;

export type Translate = (key: MessageKey, values?: MessageValues) => string;

/** Syntaxe ICU. Repli : langue demandée, puis fr-FR, puis la clé. */
export function createTranslator(
  locale: Locale,
  dictionary: Partial<Messages> = DICTIONARIES[locale],
): Translate {
  return (key, values) => {
    const messages: Partial<Record<string, string>> = dictionary;
    const fallback: Partial<Record<string, string>> = frFR;
    const template = messages[key] ?? fallback[key];
    if (template === undefined) return key;
    try {
      const message = new IntlMessageFormat(template, locale, undefined, { ignoreTag: true });
      return message.format<string>(values) as string;
    } catch {
      // Variable manquante : afficher le gabarit vaut mieux que casser la page.
      return template;
    }
  };
}
