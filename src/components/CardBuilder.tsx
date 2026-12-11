import { useEffect, useMemo, useRef, useState } from 'react';
import Card from './Card';
import AllergenIcon from './AllergenIcon';
import PrintSheet from './PrintSheet';
import type { PrintMode } from './PrintSheet';
import { allergens } from '../lib/data';
import { ENGLISH } from '../lib/types';
import { GITHUB_URL } from '../lib/site';
import { MAX_MULTI_ALLERGENS } from '../lib/multi';
import {
  cardFaces,
  cardPathFor,
  languagesFor,
  pickAllergens,
  resolveLanguage,
} from '../lib/cardFaces';

export interface CardBuilderProps {
  initialAllergen: string;
  initialLang: string;
  /** Comma-separated allergen ids for multi cards (from ?a=). */
  initialAllergens?: string[];
}

export default function CardBuilder({
  initialAllergen,
  initialLang,
  initialAllergens,
}: CardBuilderProps) {
  const startIds =
    initialAllergens && initialAllergens.length > 0
      ? pickAllergens(initialAllergens).map((a) => a.id)
      : [initialAllergen];

  const [selectedIds, setSelectedIds] = useState<string[]>(
    startIds.length > 0 ? startIds : [allergens[0].id],
  );
  const [langCode, setLangCode] = useState(initialLang);
  const [personalName, setPersonalName] = useState('');
  const [printMode, setPrintMode] = useState<PrintMode>('single');
  const [pendingPrint, setPendingPrint] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [fullscreenSide, setFullscreenSide] = useState<'front' | 'back'>('front');
  const [fullscreenScale, setFullscreenScale] = useState(1);
  const fullscreenFitRef = useRef<HTMLDivElement>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const selectedAllergens = useMemo(() => pickAllergens(selectedIds), [selectedIds]);

  const availableLanguages = languagesFor(selectedAllergens);
  const language = resolveLanguage(availableLanguages, langCode);
  const faces = cardFaces(selectedAllergens, language, personalName);
  const { isMulti, primary, frontLanguage } = faces;

  const allVerified = selectedAllergens.every(
    (a) => a.translations[language.code]?.verified === true,
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('a');
    if (!fromQuery) return;
    const ids = pickAllergens(fromQuery.split(',')).map((a) => a.id);
    if (ids.length > 0) setSelectedIds(ids);
  }, []);

  useEffect(() => {
    if (!availableLanguages.some((l) => l.code === langCode) && language.code !== langCode) {
      setLangCode(language.code);
    }
  }, [availableLanguages, langCode, language.code]);

  const cardPath = cardPathFor(selectedAllergens, language);
  const englishAllergen = primary.translations[ENGLISH].allergen;

  useEffect(() => {
    const next = `${window.location.origin}${cardPath}`;
    if (window.location.href !== next) {
      window.history.replaceState(null, '', cardPath);
    }
    const titleAllergen = isMulti
      ? selectedAllergens.map((a) => a.translations[ENGLISH].allergen).join(', ')
      : englishAllergen;
    document.title = `${titleAllergen} allergy card in ${language.name} - Open Allergy Cards`;
  }, [cardPath, isMulti, language.name, selectedAllergens, englishAllergen]);

  useEffect(() => {
    if (pendingPrint) {
      setPendingPrint(false);
      window.print();
    }
  }, [pendingPrint]);

  function handlePrint(mode: PrintMode) {
    setPrintMode(mode);
    setPendingPrint(true);
  }

  useEffect(() => {
    if (!fullscreenOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setFullscreenOpen(false);
      if (event.key === 'f' || event.key === 'F') {
        setFullscreenSide((side) => (side === 'front' ? 'back' : 'front'));
      }
    }
    window.addEventListener('keydown', onKeyDown);

    const fit = fullscreenFitRef.current;
    const syncScale = () => {
      if (!fit) return;
      const cardWidthPx = (85.6 * 96) / 25.4;
      setFullscreenScale(fit.clientWidth / cardWidthPx);
    };
    syncScale();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScale) : null;
    if (fit && resizeObserver) resizeObserver.observe(fit);
    window.addEventListener('resize', syncScale);

    let cancelled = false;
    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator) {
          wakeLockRef.current = await navigator.wakeLock.request('screen');
        }
      } catch {
        // optional
      }
    }
    void requestWakeLock();

    async function onVisibilityChange() {
      if (document.visibilityState === 'visible' && !cancelled) {
        await requestWakeLock();
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', syncScale);
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void wakeLockRef.current?.release();
      wakeLockRef.current = null;
    };
  }, [fullscreenOpen]);

  function openFullscreen() {
    setFullscreenSide('front');
    setFullscreenOpen(true);
  }

  function closeFullscreen() {
    setFullscreenOpen(false);
  }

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

  const editUrl = `${GITHUB_URL}/edit/main/data/allergens/${primary.id}.yaml`;
  const trimmedName = personalName.trim();
  const orderUrl =
    `/order?a=${selectedAllergens.map((a) => a.id).join(',')}&lang=${language.code}` +
    (trimmedName ? `&n=${encodeURIComponent(trimmedName)}` : '');

  const frontLabel =
    frontLanguage.code === ENGLISH
      ? `Front - English${isMulti ? ' (multi)' : ''}`
      : `Front - ${frontLanguage.name}${isMulti ? ' (multi)' : ''}`;
  const backLabel = `Back - English${isMulti ? ' (multi)' : ''}`;

  function renderCard(side: 'front' | 'back') {
    return <Card {...(side === 'front' ? faces.front : faces.back)} />;
  }

  const fullscreenCard = renderCard(fullscreenSide);

  return (
    <div className="card-builder">
      <div className="builder-controls no-print">
        <fieldset className="field allergen-multi-field">
          <legend>
            Allergies (select up to {MAX_MULTI_ALLERGENS})
            {isMulti ? ` - ${selectedIds.length} selected` : ''}
          </legend>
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
          Language - {availableLanguages.length} available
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
            maxLength={40}
            placeholder="e.g. Matan Touti"
            value={personalName}
            onChange={(e) => setPersonalName(e.target.value)}
          />
        </label>
      </div>

      <div className="builder-status no-print">
        {allVerified ? (
          <span className="badge badge-verified">✓ Translation verified by a native speaker</span>
        ) : (
          <span className="badge badge-unverified">
            ⚠ Community translation, not yet verified -{' '}
            <a href={editUrl} target="_blank" rel="noopener noreferrer">
              help review it
            </a>
          </span>
        )}
      </div>

      <div className="card-preview screen-only">
        <figure>
          <figcaption className="no-print">{frontLabel}</figcaption>
          {renderCard('front')}
        </figure>
        <figure>
          <figcaption className="no-print">{backLabel}</figcaption>
          {renderCard('back')}
        </figure>
      </div>

      <div className="builder-actions no-print">
        <button type="button" className="btn btn-primary" onClick={openFullscreen}>
          View online (fullscreen)
        </button>
        <button type="button" className="btn" onClick={() => handlePrint('single')}>
          Print card (or save as PDF)
        </button>
        <button type="button" className="btn" onClick={() => handlePrint('sheet')}>
          Print sheet (4 copies)
        </button>
        <a className="btn" href={orderUrl}>
          Order plastic cards
        </a>
      </div>

      <p className="builder-hint no-print">
        Free forever. Select one or more allergies (up to {MAX_MULTI_ALLERGENS}) to build a single
        clear card. Show it fullscreen, or print it and save it as a PDF. Double-sided: your
        language on the front, English on the back.
      </p>

      {fullscreenOpen && (
        <div
          className="card-fullscreen no-print"
          role="dialog"
          aria-modal="true"
          aria-label={`Allergy card - ${frontLanguage.name}`}
        >
          <div className="card-fullscreen-bar">
            <p className="card-fullscreen-title">
              {fullscreenSide === 'front' ? frontLabel : backLabel}
            </p>
            <div className="card-fullscreen-actions">
              {frontLanguage.code !== ENGLISH && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    setFullscreenSide((side) => (side === 'front' ? 'back' : 'front'))
                  }
                >
                  {fullscreenSide === 'front' ? 'Show English' : `Show ${frontLanguage.name}`}
                </button>
              )}
              <button type="button" className="btn btn-primary" onClick={closeFullscreen}>
                Close
              </button>
            </div>
          </div>

          <button
            type="button"
            className="card-fullscreen-stage"
            onClick={() =>
              frontLanguage.code !== ENGLISH &&
              setFullscreenSide((side) => (side === 'front' ? 'back' : 'front'))
            }
            aria-label={
              frontLanguage.code === ENGLISH
                ? 'Allergy card'
                : 'Tap to flip between languages'
            }
          >
            <div className="card-fullscreen-fit" ref={fullscreenFitRef}>
              <div
                className="card-fullscreen-scale"
                style={{ transform: `scale(${fullscreenScale})` }}
              >
                {fullscreenCard}
              </div>
            </div>
          </button>

          <p className="card-fullscreen-hint">
            {frontLanguage.code === ENGLISH
              ? 'Hand your phone to staff. Press Close or Escape when done.'
              : 'Tap the card to flip. Hand your phone to staff. Press Close or Escape when done.'}
          </p>
        </div>
      )}

      <PrintSheet mode={printMode} faces={faces} cardPath={cardPath} />
    </div>
  );
}
