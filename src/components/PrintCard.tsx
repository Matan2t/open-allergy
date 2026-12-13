import { useEffect, useState } from 'react';
import PrintSheet from './PrintSheet';
import { cardFaces, cardPathFor, languagesFor, pickAllergens } from '../lib/cardFaces';
import { CARD_NAME_MAX } from '../lib/order';

/** The card in ?a=<ids>&l=<language>&n=<name>, or null unless every part names something real. */
function cardFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const ids = (params.get('a') ?? '').split(',');
  const selected = pickAllergens(ids);
  const language = languagesFor(selected).find((l) => l.code === params.get('l'));
  if (selected.length === 0 || selected.length !== ids.length || !language) return null;
  const name = (params.get('n') ?? '').slice(0, CARD_NAME_MAX);
  return {
    faces: cardFaces(selected, language, name),
    cardPath: cardPathFor(selected, language),
  };
}

/**
 * The builder's "Print card" output for the card in the query. Browser Run
 * turns this page into an order's card PDF once `data-print-ready` is set on
 * the body.
 */
export default function PrintCard() {
  const [card] = useState(cardFromQuery);

  useEffect(() => {
    if (!card) return;
    let cancelled = false;
    // Cards refit their text when the web fonts finish loading; one more frame lets that paint.
    requestAnimationFrame(() => {
      void document.fonts.ready.then(() =>
        requestAnimationFrame(() => {
          if (!cancelled) document.body.dataset.printReady = 'true';
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [card]);

  if (!card) return <p className="print-error">This card link is not valid.</p>;
  return <PrintSheet mode="single" faces={card.faces} cardPath={card.cardPath} />;
}
