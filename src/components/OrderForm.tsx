import { useEffect, useMemo, useState } from 'react';
import Card from './Card';
import AllergenIcon from './AllergenIcon';
import { allergens } from '../lib/data';
import { ENGLISH } from '../lib/types';
import { MAX_MULTI_ALLERGENS } from '../lib/multi';
import {
  cardFaces,
  cardPathFor,
  languagesFor,
  pickAllergens,
  resolveLanguage,
} from '../lib/cardFaces';

const NAME_MAX_LENGTH = 40;

export default function OrderForm() {
  const [selectedIds, setSelectedIds] = useState<string[]>([allergens[0].id]);
  const [langCode, setLangCode] = useState(ENGLISH);
  const [personalName, setPersonalName] = useState('');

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
    if (name) setPersonalName(name.slice(0, NAME_MAX_LENGTH));
  }, []);

  const selectedAllergens = useMemo(() => pickAllergens(selectedIds), [selectedIds]);
  const availableLanguages = languagesFor(selectedAllergens);
  const language = resolveLanguage(availableLanguages, langCode);
  const faces = cardFaces(selectedAllergens, language, personalName);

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

  return (
    <div className="order-form">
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
          maxLength={NAME_MAX_LENGTH}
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

      <button type="button" className="btn btn-primary" disabled>
        Online ordering opens soon
      </button>
      <p className="price-note">
        Until then, you can <a href={cardPathFor(selectedAllergens, language)}>print this card for free</a>.
      </p>
    </div>
  );
}
