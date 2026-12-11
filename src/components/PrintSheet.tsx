import Card from './Card';
import type { CardFaces } from '../lib/cardFaces';
import { SITE_HOST } from '../lib/site';

export type PrintMode = 'single' | 'sheet';

export interface PrintSheetProps {
  mode: PrintMode;
  faces: CardFaces;
  /** Card path shown in the footer, e.g. `/cards/milk/english`. */
  cardPath: string;
}

/** What "Print card" and "Print sheet" print: front and back pairs with cut and fold guides. */
export default function PrintSheet({ mode, faces, cardPath }: PrintSheetProps) {
  return (
    <div className={`print-area ${mode === 'single' ? 'print-single' : 'print-sheet'}`}>
      <div className="print-page">
        <p className="print-note">
          {mode === 'single'
            ? 'Cut along the dashed line. Fold along the dotted line so the two sides are back to back, then glue them together.'
            : 'Cut along the dashed lines. Fold each card along the dotted line so the two sides are back to back, then glue them together.'}
        </p>
        <div className="print-pairs">
          {Array.from({ length: mode === 'single' ? 1 : 4 }, (_, i) => (
            <div className="print-pair" key={i}>
              <Card {...faces.front} />
              <Card {...faces.back} />
            </div>
          ))}
        </div>
        <p className="print-footer">
          <span>
            {SITE_HOST}
            {cardPath}
          </span>
          <span>Print at 100% (actual size). Each side is 85.6 × 54 mm.</span>
        </p>
      </div>
      {/* No size: the browser uses the printer's paper (A4 or Letter). Zero margins drop the browser's date and URL headers. */}
      <style>{'@page { margin: 0; }'}</style>
    </div>
  );
}
