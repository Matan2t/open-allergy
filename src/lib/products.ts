/**
 * Product catalog: the single source of truth for what we sell and what it costs.
 * Plain TypeScript with no Astro or Vite imports, so the Worker can import it too.
 * Prices are integers in agorot (1 ILS = 100 agorot).
 */

export interface Product {
  id: string;
  /**
   * Shown on the site and printed on the receipt. SUMIT finds its item by this
   * exact name (creating it on first use), so renaming starts a new item there.
   */
  name: string;
  priceAgorot: number;
  /** Copies the print shop prints from the one-page card PDF. */
  cardCopies: number;
  contents: string[];
}

export const SHIPPING = { name: 'Shipping', priceAgorot: 4000 } as const;

/** We dispatch within this many days of payment. */
export const DISPATCH_DAYS = 14;

/**
 * Value of 1 ILS in other currencies, only for the "about $X / €Y" hint next to the price.
 * Customers are always charged in ILS. Update by hand now and then.
 */
export const APPROX_RATES = { USD: 0.27, EUR: 0.25, updated: '2026-12-10' } as const;

export const BASIC_PACKAGE: Product = {
  id: 'basic-package',
  name: 'Basic package: 5 allergy cards, clear card holder, breakaway lanyard, retractable badge reel',
  priceAgorot: 20000,
  cardCopies: 5,
  contents: [
    '5 identical double-sided plastic allergy cards (credit-card size, 85.6 × 54 mm)',
    '1 clear card holder',
    '1 breakaway lanyard (releases when pulled, safer for children)',
    '1 retractable badge reel (yo-yo) for a belt or bag',
  ],
};

export const PRODUCTS: Record<string, Product> = { [BASIC_PACKAGE.id]: BASIC_PACKAGE };

export function totalAgorot(product: Product): number {
  return product.priceAgorot + SHIPPING.priceAgorot;
}

/** "240 ILS", or "240.50 ILS" when there are agorot. */
export function formatIls(agorot: number): string {
  const ils = agorot / 100;
  return `${Number.isInteger(ils) ? ils : ils.toFixed(2)} ILS`;
}

/** "about $65 / €60", rounded to whole units. */
export function formatApprox(agorot: number): string {
  const ils = agorot / 100;
  const usd = Math.round(ils * APPROX_RATES.USD);
  const eur = Math.round(ils * APPROX_RATES.EUR);
  return `about $${usd} / €${eur}`;
}
