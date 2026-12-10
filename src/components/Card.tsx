import { useLayoutEffect, useRef } from 'react';
import type { Language, Translation } from '../lib/types';
import { CARD_FOOTER_BRAND } from '../lib/site';
import { multiStringsFor } from '../lib/multi';
import AllergenIcon from './AllergenIcon';

const CARD_HEIGHT_MM = 54;
const FIT_MIN = 0.7;
const FIT_STEPS = 7;
const FIT_SLACK_MM = 0.5;

/**
 * The question sits at the bottom of the body (margin-top: auto), so the gap
 * above it is the free space. Measured against the card's own height, so it
 * also works inside the scaled fullscreen view.
 */
function bodyFits(card: HTMLElement): boolean {
  const columns = card.querySelector('.ac-columns');
  const question = card.querySelector('.ac-question');
  if (!columns || !question) return true;
  const pxPerMm = card.getBoundingClientRect().height / CARD_HEIGHT_MM;
  const free = question.getBoundingClientRect().top - columns.getBoundingClientRect().bottom;
  if (free < FIT_SLACK_MM * pxPerMm) return false;
  return ![...card.querySelectorAll('.ac-body > *, .ac-found, .ac-caution')].some(
    (el) => el.scrollWidth > el.clientWidth + 1,
  );
}

/** Shrinks the body text (down to FIT_MIN) until long translations fit the card. */
function fitCard(card: HTMLElement) {
  if (card.getBoundingClientRect().height === 0) return;
  card.style.setProperty('--ac-fit', '1');
  if (bodyFits(card)) return;
  let lo = FIT_MIN;
  let hi = 1;
  for (let i = 0; i < FIT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    card.style.setProperty('--ac-fit', mid.toFixed(3));
    if (bodyFits(card)) lo = mid;
    else hi = mid;
  }
  card.style.setProperty('--ac-fit', lo.toFixed(3));
}

export interface MultiAllergenItem {
  id: string;
  emoji: string;
  name: string;
}

export interface CardSideProps {
  language: Language;
  personalName?: string;
  /** Single-allergy mode (default). */
  translation?: Translation;
  emoji?: string;
  allergenId?: string;
  /** Multi-allergy mode: localized names + emojis. */
  multiItems?: MultiAllergenItem[];
}

/**
 * One side of the card at exact CR80 physical size (85.6mm × 54mm).
 * Theme A - Signal Red. Supports single or multi-allergen layouts.
 */
export default function Card({
  language,
  translation,
  emoji = '',
  allergenId,
  personalName,
  multiItems,
}: CardSideProps) {
  const isMulti = Boolean(multiItems && multiItems.length > 1);
  const multi = multiStringsFor(language.code);
  const names = multiItems?.map((i) => i.name).join(', ') ?? '';
  const label =
    isMulti
      ? `Multi allergy card in ${language.name}`
      : `${translation?.allergen ?? 'Allergy'} allergy card in ${language.name}`;

  const cardRef = useRef<HTMLDivElement>(null);
  const fitKey = `${language.code}|${isMulti ? names : (translation?.statement ?? '')}`;

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const refit = () => fitCard(card);
    refit();
    let active = true;
    void document.fonts?.ready.then(() => active && refit());
    document.fonts?.addEventListener('loadingdone', refit);
    return () => {
      active = false;
      document.fonts?.removeEventListener('loadingdone', refit);
    };
  }, [fitKey]);

  return (
    <div
      ref={cardRef}
      className={`allergy-card${isMulti ? ' allergy-card--multi' : ''}`}
      dir={language.direction}
      lang={language.locale || language.code}
      role="img"
      aria-label={label}
    >
      <header className="ac-header">
        <span className="ac-title">{language.strings.cardTitle}</span>
        <span className="ac-no-icon" aria-hidden="true">
          {isMulti ? (
            <span className="ac-emoji-stack">
              {multiItems!.slice(0, 3).map((item) => (
                <AllergenIcon key={item.id} id={item.id} emoji={item.emoji} className="ac-icon" />
              ))}
            </span>
          ) : (
            <AllergenIcon id={allergenId} emoji={emoji} className="ac-emoji ac-icon" />
          )}
          <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="32" cy="32" r="28" fill="#fff" stroke="#d90429" strokeWidth="5" />
            <line
              x1="14"
              y1="50"
              x2="50"
              y2="14"
              stroke="#d90429"
              strokeWidth="5.5"
              strokeLinecap="round"
            />
          </svg>
        </span>
      </header>

      <div className="ac-body">
        {isMulti ? (
          <>
            <p className="ac-statement">
              {multi.lead} {names}
            </p>
            <p className="ac-description">{multi.body}</p>
            <div className="ac-columns">
              <div className="ac-found">
                <p className="ac-found-label">{multi.label}</p>
                <ul className="ac-found-list ac-multi-list">
                  {multiItems!.map((item) => (
                    <li key={item.id}>
                      <AllergenIcon id={item.id} emoji={item.emoji} className="ac-list-icon" />{' '}
                      {item.name}
                    </li>
                  ))}
                </ul>
              </div>
              <aside className="ac-caution">
                <strong>{language.strings.cautionTitle}</strong>
                <p>{language.strings.cautionText}</p>
              </aside>
            </div>
            <p className="ac-question">{multi.question}</p>
          </>
        ) : (
          <>
            <p className="ac-statement">{translation!.statement}</p>
            <p className="ac-description">{translation!.description}</p>
            <div className="ac-columns">
              <div className="ac-found">
                <p className="ac-found-label">{translation!.foundInLabel}</p>
                <ul className="ac-found-list">
                  {translation!.foundIn.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <aside className="ac-caution">
                <strong>{language.strings.cautionTitle}</strong>
                <p>{language.strings.cautionText}</p>
              </aside>
            </div>
            <p className="ac-question">{translation!.question}</p>
          </>
        )}
      </div>

      <footer className="ac-footer">
        {personalName ? <span className="ac-name">{personalName}</span> : <span />}
        <span className="ac-brand">{CARD_FOOTER_BRAND}</span>
      </footer>
    </div>
  );
}
