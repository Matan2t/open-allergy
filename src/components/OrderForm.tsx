import { useEffect, useMemo, useRef, useState } from 'react';
import PhoneInput, { isSupportedCountry, isValidPhoneNumber, type Value } from 'react-phone-number-input';
import flags from 'react-phone-number-input/flags';
import 'react-phone-number-input/style.css';
import Card from './Card';
import AllergenIcon from './AllergenIcon';
import TurnstileField, { type TurnstileHandle } from './TurnstileField';
import { useVisitorCountry } from './useVisitorCountry';
import { allergens } from '../lib/data';
import { ENGLISH } from '../lib/types';
import { MAX_MULTI_ALLERGENS } from '../lib/multi';
import { COUNTRY_CODES, countryName } from '../lib/countries';
import { CARD_NAME_MAX, CUSTOMER_LIMITS, type OrderError, type OrderRequest } from '../lib/order';
import { BASIC_PACKAGE, DISPATCH_DAYS, formatIls, totalAgorot } from '../lib/products';
import {
  cardFaces,
  cardPathFor,
  languagesFor,
  pickAllergens,
  resolveLanguage,
} from '../lib/cardFaces';

type Status = { kind: 'idle' } | { kind: 'submitting' } | { kind: 'error'; message: string };

const CHECK_FORM = 'Check the form and try again.';

const ERROR_MESSAGES: Partial<Record<OrderError, string>> = {
  invalid_card: 'Choose your allergies and a card language again.',
  invalid_card_name: `The name on the card can have up to ${CARD_NAME_MAX} characters.`,
  invalid_name: 'Enter the full name for shipping.',
  invalid_email: 'Enter a valid email address.',
  invalid_phone: 'Enter a valid phone number.',
  invalid_street: 'Enter the street address.',
  invalid_city: 'Enter the city.',
  invalid_zip: 'Check the postal code (letters, numbers, spaces and hyphens only).',
  invalid_country: 'Choose the country.',
  invalid_consent: 'Tick the box to agree to the terms.',
  test_email_only: 'This is a test site: only allow-listed test email addresses can order here.',
  verification_failed: 'The verification check failed. Please try again.',
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  unavailable: 'Ordering is temporarily unavailable. Please try again later.',
};

const COUNTRY_OPTIONS = COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort(
  (a, b) => a.name.localeCompare(b.name),
);

interface Props {
  /** Shows the checkout part of the form; off until online ordering opens. */
  ordering: boolean;
  /** Public Turnstile site key. */
  siteKey: string;
}

export default function OrderForm({ ordering, siteKey }: Props) {
  const [selectedIds, setSelectedIds] = useState<string[]>([allergens[0].id]);
  const [langCode, setLangCode] = useState(ENGLISH);
  const [personalName, setPersonalName] = useState('');
  const [canceled, setCanceled] = useState(false);

  const [visitorCountry] = useVisitorCountry();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState<Value>();
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [zip, setZip] = useState('');
  const [chosenCountry, setChosenCountry] = useState('');
  const [consent, setConsent] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const turnstileRef = useRef<TurnstileHandle>(null);

  // Prefill from the builder's link: ?a=<ids>&lang=<code>&n=<name>, or the older ?allergen=<id>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ids = pickAllergens((params.get('a') ?? params.get('allergen') ?? '').split(',')).map(
      (a) => a.id,
    );
    if (ids.length > 0) setSelectedIds(ids);
    const lang = params.get('lang');
    if (lang) setLangCode(lang);
    const name = params.get('n');
    if (name) setPersonalName(name.slice(0, CARD_NAME_MAX));
    setCanceled(params.get('canceled') === '1');
  }, []);

  const selectedAllergens = useMemo(() => pickAllergens(selectedIds), [selectedIds]);
  const availableLanguages = languagesFor(selectedAllergens);
  const language = resolveLanguage(availableLanguages, langCode);
  const faces = cardFaces(selectedAllergens, language, personalName);

  const country =
    chosenCountry || (visitorCountry && COUNTRY_CODES.includes(visitorCountry) ? visitorCountry : '');
  const total = totalAgorot(BASIC_PACKAGE);

  function toggleAllergen(id: string) {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev;
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= MAX_MULTI_ALLERGENS) return prev;
      return [...prev, id];
    });
  }

  function resetWidget() {
    setToken('');
    turnstileRef.current?.reset();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!phone || !isValidPhoneNumber(phone)) {
      setStatus({ kind: 'error', message: ERROR_MESSAGES.invalid_phone! });
      return;
    }
    if (!token) {
      setStatus({ kind: 'error', message: 'Complete the verification check and try again.' });
      return;
    }

    const order: OrderRequest = {
      product: BASIC_PACKAGE.id,
      card: {
        allergens: selectedAllergens.map((a) => a.id),
        lang: language.code,
        name: personalName.trim(),
      },
      customer: { name: fullName, email, phone, street, city, zip, country },
      consent,
      turnstileToken: token,
      oa_hp: honeypot,
    };

    setStatus({ kind: 'submitting' });
    try {
      const response = await fetch('/api/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(order),
      });
      let data: { redirectUrl?: string; error?: OrderError } | null = null;
      try {
        data = (await response.json()) as { redirectUrl?: string; error?: OrderError };
      } catch {
        data = null;
      }

      if (response.ok && data?.redirectUrl) {
        window.location.assign(data.redirectUrl);
        return;
      }
      resetWidget();
      const message =
        (data?.error && ERROR_MESSAGES[data.error]) ??
        (response.status === 429 ? ERROR_MESSAGES.rate_limited! : CHECK_FORM);
      setStatus({ kind: 'error', message });
    } catch {
      resetWidget();
      setStatus({ kind: 'error', message: 'Could not reach the site. Check your connection and try again.' });
    }
  }

  const cardChoice = (
    <>
      <fieldset className="field allergen-multi-field">
        <legend>Allergies on your card (up to {MAX_MULTI_ALLERGENS})</legend>
        <div className="allergen-checkboxes">
          {allergens.map((a) => {
            const checked = selectedIds.includes(a.id);
            const disabled = !checked && selectedIds.length >= MAX_MULTI_ALLERGENS;
            return (
              <label key={a.id} className={`allergen-check${disabled ? ' is-disabled' : ''}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => toggleAllergen(a.id)}
                />
                <span className="allergen-check-label">
                  <AllergenIcon id={a.id} emoji={a.emoji} className="allergen-check-icon" />{' '}
                  {a.translations[ENGLISH].allergen}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <label className="field">
        Card language (English is always on the back) - {availableLanguages.length} available
        <select value={language.code} onChange={(e) => setLangCode(e.target.value)}>
          {availableLanguages.map((l) => (
            <option key={l.code} value={l.code}>
              {l.flag ?? ''} {l.name} - {l.nativeName}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        Name on card (optional)
        <input
          type="text"
          maxLength={CARD_NAME_MAX}
          placeholder="e.g. Maria Cohen"
          value={personalName}
          onChange={(e) => setPersonalName(e.target.value)}
        />
      </label>

      <div className="card-preview screen-only">
        <figure>
          <figcaption>Front - {faces.frontLanguage.name}</figcaption>
          <Card {...faces.front} />
        </figure>
        <figure>
          <figcaption>Back - English</figcaption>
          <Card {...faces.back} />
        </figure>
      </div>
      <p className="price-note">All 5 cards in the package are printed with this design.</p>
    </>
  );

  if (!ordering) {
    return (
      <div className="order-form">
        {cardChoice}
        <button type="button" className="btn btn-primary" disabled>
          Online ordering opens soon
        </button>
        <p className="price-note">
          Until then, you can <a href={cardPathFor(selectedAllergens, language)}>print this card for free</a>.
        </p>
      </div>
    );
  }

  return (
    <form className="order-form" onSubmit={handleSubmit}>
      {canceled && (
        <p className="notice">Payment was canceled. Your card design is kept below.</p>
      )}

      {cardChoice}

      <fieldset className="order-customer">
        <legend>Shipping details</legend>
        <label className="field">
          Full name
          <input
            type="text"
            name="name"
            autoComplete="name"
            required
            maxLength={CUSTOMER_LIMITS.name}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </label>
        <label className="field">
          Email (for your receipt and card file)
          <input
            type="email"
            name="email"
            autoComplete="email"
            required
            maxLength={CUSTOMER_LIMITS.email}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="field">
          Phone (for the courier)
          <PhoneInput
            international
            flags={flags}
            defaultCountry={country && isSupportedCountry(country) ? country : undefined}
            value={phone}
            onChange={setPhone}
            limitMaxLength
            countryCallingCodeEditable={false}
            name="phone"
            autoComplete="tel"
            required
          />
        </label>
        <label className="field">
          Country
          <select
            name="country"
            autoComplete="country"
            required
            value={country}
            onChange={(e) => setChosenCountry(e.target.value)}
          >
            <option value="" disabled>
              Choose a country
            </option>
            {COUNTRY_OPTIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Street address
          <input
            type="text"
            name="street"
            autoComplete="address-line1"
            required
            maxLength={CUSTOMER_LIMITS.street}
            placeholder="Street, house and apartment number"
            value={street}
            onChange={(e) => setStreet(e.target.value)}
          />
        </label>
        <label className="field">
          City
          <input
            type="text"
            name="city"
            autoComplete="address-level2"
            required
            maxLength={CUSTOMER_LIMITS.city}
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </label>
        <label className="field">
          Postal code (if your country uses one)
          <input
            type="text"
            name="zip"
            autoComplete="postal-code"
            maxLength={CUSTOMER_LIMITS.zip}
            value={zip}
            onChange={(e) => setZip(e.target.value)}
          />
        </label>
        <p className="price-note">
          Delivery outside Israel takes longer. Customs duties, if any, are paid by the recipient.
          You are charged in Israeli shekels, so your bank may add a foreign-transaction fee.
        </p>
      </fieldset>

      <label className="consent-check">
        <input
          type="checkbox"
          required
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span>
          I agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>. I
          understand that my cards are made for me, so the order can't be cancelled or refunded
          after payment; if something goes wrong, you send free replacement cards. I agree that my
          name, allergy details and shipping address are used to print and ship my cards, and are
          shared with our print and shipping partner for that purpose.
        </span>
      </label>

      <div className="contact-honeypot" aria-hidden="true">
        <label>
          Company
          <input
            type="text"
            name="oa_hp"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </label>
      </div>

      <TurnstileField ref={turnstileRef} siteKey={siteKey} onToken={setToken} />

      {status.kind === 'error' && <p className="alert alert-error">{status.message}</p>}

      <p className="price-note">
        Dispatched within {DISPATCH_DAYS} days by tracked mail. Your cards are made for you, so
        orders can't be cancelled or refunded after payment. If something goes wrong, we send free
        replacement cards.
      </p>
      <button type="submit" className="btn btn-primary" disabled={status.kind === 'submitting'}>
        {status.kind === 'submitting' ? 'Opening payment…' : `Continue to payment - ${formatIls(total)}`}
      </button>
    </form>
  );
}
