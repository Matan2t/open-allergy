import type { CardSideProps, MultiAllergenItem } from '../components/Card';
import { allergens, languages } from './data';
import { MAX_MULTI_ALLERGENS } from './multi';
import { ENGLISH } from './types';
import type { Allergen, Language } from './types';

export interface CardFaces {
  isMulti: boolean;
  primary: Allergen;
  frontLanguage: Language;
  backLanguage: Language;
  front: CardSideProps;
  back: CardSideProps;
}

const english = languages.find((l) => l.code === ENGLISH) ?? languages[0];

/** Known allergens for the given ids, in order, without duplicates, at most MAX_MULTI_ALLERGENS. */
export function pickAllergens(ids: readonly string[]): Allergen[] {
  const unique = [...new Set(ids.map((id) => id.trim()))];
  return unique
    .map((id) => allergens.find((a) => a.id === id))
    .filter((a): a is Allergen => Boolean(a))
    .slice(0, MAX_MULTI_ALLERGENS);
}

/** Languages every selected allergen is translated into, sorted by name. */
export function languagesFor(selected: readonly Allergen[]): Language[] {
  return languages
    .filter((l) => selected.every((a) => a.translations[l.code]))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The requested language if available, otherwise English, otherwise the first available one. */
export function resolveLanguage(available: readonly Language[], code: string): Language {
  return (
    available.find((l) => l.code === code) ??
    available.find((l) => l.code === ENGLISH) ??
    available[0] ??
    english
  );
}

export function buildMultiItems(
  selected: readonly Allergen[],
  langCode: string,
): MultiAllergenItem[] {
  return selected.map((a) => ({
    id: a.id,
    emoji: a.emoji,
    name: a.translations[langCode]?.allergen ?? a.translations[ENGLISH]?.allergen ?? a.id,
  }));
}

/** The two sides of a card: the chosen language on the front, English on the back. */
export function cardFaces(
  selected: readonly Allergen[],
  language: Language,
  personalName?: string,
): CardFaces {
  const isMulti = selected.length > 1;
  const primary = selected[0] ?? allergens[0];
  const name = personalName || undefined;

  if (isMulti) {
    return {
      isMulti,
      primary,
      frontLanguage: language,
      backLanguage: english,
      front: { language, multiItems: buildMultiItems(selected, language.code), personalName: name },
      back: { language: english, multiItems: buildMultiItems(selected, ENGLISH), personalName: name },
    };
  }

  const singleFront = primary.translations[language.code];
  const singleBack = primary.translations[ENGLISH];
  const frontLanguage = singleFront ? language : english;
  const side = { emoji: primary.emoji, allergenId: primary.id, personalName: name };
  return {
    isMulti,
    primary,
    frontLanguage,
    backLanguage: english,
    front: { ...side, language: frontLanguage, translation: singleFront ?? singleBack },
    back: { ...side, language: english, translation: singleBack },
  };
}

/** Public URL path of the card in the builder. */
export function cardPathFor(selected: readonly Allergen[], language: Language): string {
  const primary = selected[0] ?? allergens[0];
  return selected.length > 1
    ? `/cards/multi/${language.code}?a=${selected.map((a) => a.id).join(',')}`
    : `/cards/${primary.id}/${language.code}`;
}
