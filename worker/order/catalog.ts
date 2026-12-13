import { CARD_NAME_MAX, type CardCatalog, type CardChoice } from '../../src/lib/order';
import { CONTROL_CHARS } from '../http';
import type { Env } from '../env';

/** Assets only change with a deploy, which starts new isolates, so one copy per isolate is enough. */
let cached: CardCatalog | undefined;

/** The assets binding only looks at the path, so any origin works (cron runs have no request). */
export async function loadCatalog(env: Env): Promise<CardCatalog> {
  if (cached) return cached;
  const response = await env.ASSETS.fetch(new Request('https://assets.invalid/catalog.json'));
  if (!response.ok) throw new Error(`catalog_${response.status}`);
  cached = (await response.json()) as CardCatalog;
  return cached;
}

/**
 * A card the builder can draw: 1 to maxAllergens known allergens, a language
 * every one of them is translated into, and an optional short name.
 */
export function checkCard(
  catalog: CardCatalog,
  input: unknown,
): CardChoice | 'invalid_card' | 'invalid_card_name' {
  if (typeof input !== 'object' || input === null) return 'invalid_card';
  const { allergens, lang, name } = input as Record<string, unknown>;

  if (
    !Array.isArray(allergens) ||
    allergens.length < 1 ||
    allergens.length > catalog.maxAllergens ||
    !allergens.every((id): id is string => typeof id === 'string') ||
    new Set(allergens).size !== allergens.length
  ) {
    return 'invalid_card';
  }
  const chosen = allergens.map((id) => catalog.allergens.find((a) => a.id === id));
  if (typeof lang !== 'string' || !catalog.languages.some((l) => l.code === lang)) {
    return 'invalid_card';
  }
  if (!chosen.every((a) => a?.languages.includes(lang))) return 'invalid_card';

  if (name !== undefined && typeof name !== 'string') return 'invalid_card_name';
  const trimmed = (name ?? '').trim();
  if (trimmed.length > CARD_NAME_MAX || CONTROL_CHARS.test(trimmed)) return 'invalid_card_name';

  return { allergens, lang, name: trimmed };
}
