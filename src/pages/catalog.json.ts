import type { APIRoute } from 'astro';
import { allergens, languages } from '../lib/data';
import { MAX_MULTI_ALLERGENS } from '../lib/multi';
import type { CardCatalog } from '../lib/order';
import { ENGLISH } from '../lib/types';

/** Built at build time; the Worker reads it to validate card choices on orders. */
export const GET: APIRoute = () => {
  const catalog: CardCatalog = {
    maxAllergens: MAX_MULTI_ALLERGENS,
    allergens: allergens.map((a) => ({
      id: a.id,
      name: a.translations[ENGLISH]?.allergen ?? a.id,
      languages: Object.keys(a.translations),
    })),
    languages: languages.map((l) => ({ code: l.code, name: l.name })),
  };
  return new Response(JSON.stringify(catalog), {
    headers: { 'Content-Type': 'application/json' },
  });
};
