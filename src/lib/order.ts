/**
 * The order request and its field limits, shared by the order form and the
 * Worker. Pure TypeScript with no Vite imports, so the Worker can import it.
 */

export const CARD_NAME_MAX = 40;

export const CUSTOMER_LIMITS = {
  name: 80,
  email: 254,
  street: 120,
  city: 80,
  zip: 20,
} as const;

export interface CardChoice {
  allergens: string[];
  lang: string;
  /** Personal name printed on the card; empty for none. */
  name: string;
}

export interface CustomerDetails {
  name: string;
  email: string;
  /** International E.164 format, e.g. +972501234567. */
  phone: string;
  street: string;
  city: string;
  /** Empty when the country has no postal codes. */
  zip: string;
  /** ISO 3166-1 alpha-2 code from COUNTRY_CODES. */
  country: string;
}

export interface OrderRequest {
  product: string;
  card: CardChoice;
  customer: CustomerDetails;
  consent: boolean;
  turnstileToken: string;
  /** Honeypot. Real submissions leave this empty. */
  oa_hp: string;
}

/** Body of `/catalog.json`: the allergens and languages a card can use. */
export interface CardCatalog {
  maxAllergens: number;
  allergens: { id: string; name: string; languages: string[] }[];
  languages: { code: string; name: string }[];
}

/** Error codes returned by POST /api/order. */
export type OrderError =
  | 'forbidden'
  | 'too_large'
  | 'invalid_request'
  | 'invalid_product'
  | 'invalid_card'
  | 'invalid_card_name'
  | 'invalid_name'
  | 'invalid_email'
  | 'invalid_phone'
  | 'invalid_street'
  | 'invalid_city'
  | 'invalid_zip'
  | 'invalid_country'
  | 'invalid_consent'
  | 'test_email_only'
  | 'verification_failed'
  | 'rate_limited'
  | 'unavailable';
