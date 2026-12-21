// The languages Atalaia speaks. pt-BR.ts is the source catalog; en.ts must match its shape, so a
// missing key or a function with other parameters fails the type check. To add a language, add its
// file, its entry in CATALOGS and LANGS, and a rule in resolveLang.
import type { Settings } from '../protocol.ts';
import { en } from './en.ts';
import { ptBR, type Messages } from './pt-BR.ts';

export type { Messages };
export type Lang = 'en' | 'pt-BR';

const CATALOGS: Record<Lang, Messages> = { en, 'pt-BR': ptBR };

/** Each language as it calls itself, for the picker in Settings. */
export const LANGS: [Lang, string][] = [
  ['en', 'English'],
  ['pt-BR', 'Português (Brasil)'],
];

/** The language in effect: the one you chose, or the first one we speak among the system's ("pt-PT" too). */
export function resolveLang(setting: Settings['language'], preferred: readonly string[]): Lang {
  if (setting !== 'system') return setting;
  for (const p of preferred) {
    const l = p.toLowerCase();
    if (l.startsWith('pt')) return 'pt-BR';
    if (l.startsWith('en')) return 'en';
  }
  return 'en';
}

/** The texts in the language in effect. A live binding: read it when you need a text, not once at load. */
export let m: Messages = ptBR;
/** The language in effect, also the locale for dates and numbers. */
export let lang: Lang = 'pt-BR';

export function setLang(l: Lang): void {
  lang = l;
  m = CATALOGS[l];
}

export function catalog(l: Lang): Messages {
  return CATALOGS[l];
}

/** A number as people write it in the language in effect (1.5 or 1,5; 5,000 or 5.000). */
export function num(v: number, opts?: Intl.NumberFormatOptions): string {
  return v.toLocaleString(lang, opts);
}

/** Reads a decimal number as people type it in the language in effect; NaN if it isn't one. */
export function parseNum(text: string): number {
  const t = text.trim();
  return Number(lang === 'pt-BR' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''));
}
