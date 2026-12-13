import { useState } from 'react';
import { BASIC_PACKAGE, formatIls, totalAgorot } from '../lib/products';

type State =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'paid'; redirectUrl: string; cardUrl: string | null }
  | { kind: 'error'; message: string };

const ORDER_ID = /^sim_[a-z2-7]{26}$/;

/** Stands in for the payment provider's page in simulate mode. */
export default function SimulatePay() {
  const [orderId] = useState(() => new URLSearchParams(window.location.search).get('o') ?? '');
  const [state, setState] = useState<State>({ kind: 'idle' });

  if (!ORDER_ID.test(orderId)) {
    return <p className="alert alert-error">This simulated payment link is not valid.</p>;
  }

  async function pay(outcome: 'success' | 'cancel') {
    setState({ kind: 'busy' });
    try {
      const response = await fetch('/api/simulate/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, outcome }),
      });
      const data = (await response.json().catch(() => null)) as {
        redirectUrl?: string;
        cardUrl?: string | null;
      } | null;
      if (!response.ok || !data?.redirectUrl) {
        const message =
          response.status === 404
            ? 'Simulated payments are off on this site, or the order does not exist.'
            : response.status === 409
              ? 'This order can no longer be paid.'
              : response.status === 429
                ? 'Too many attempts. Wait a minute and try again.'
                : 'The simulated payment failed. Try again.';
        setState({ kind: 'error', message });
        return;
      }
      if (outcome === 'cancel') {
        window.location.assign(data.redirectUrl);
        return;
      }
      setState({ kind: 'paid', redirectUrl: data.redirectUrl, cardUrl: data.cardUrl ?? null });
    } catch {
      setState({ kind: 'error', message: 'Could not reach the site. Try again.' });
    }
  }

  if (state.kind === 'paid') {
    return (
      <div className="order-form">
        <p className="alert alert-success">
          Simulated payment recorded for order <code>{orderId}</code>.
        </p>
        {state.cardUrl && (
          <p className="price-note">
            The card PDF is being made and is ready in about 20 seconds:{' '}
            <a href={state.cardUrl} target="_blank" rel="noopener">
              open the card PDF
            </a>{' '}
            (link valid for 1 hour).
          </p>
        )}
        <a className="btn btn-primary" href={state.redirectUrl}>
          Continue to the thank-you page
        </a>
      </div>
    );
  }

  return (
    <div className="order-form">
      <dl className="price-list">
        <div>
          <dt>Order</dt>
          <dd>
            <code>{orderId}</code>
          </dd>
        </div>
        <div>
          <dt>{BASIC_PACKAGE.name}</dt>
          <dd>{formatIls(totalAgorot(BASIC_PACKAGE))}</dd>
        </div>
      </dl>
      {state.kind === 'error' && <p className="alert alert-error">{state.message}</p>}
      <div className="builder-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={state.kind === 'busy'}
          onClick={() => void pay('success')}
        >
          Simulate success
        </button>
        <button
          type="button"
          className="btn"
          disabled={state.kind === 'busy'}
          onClick={() => void pay('cancel')}
        >
          Simulate cancel
        </button>
      </div>
    </div>
  );
}
