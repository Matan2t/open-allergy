import { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from 'react';

interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
  reset: (widgetId: string) => void;
}

export interface TurnstileHandle {
  reset: () => void;
}

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function turnstileApi(): TurnstileApi | undefined {
  return (window as Window & { turnstile?: TurnstileApi }).turnstile;
}

function loadTurnstile(): Promise<TurnstileApi> {
  const ready = turnstileApi();
  if (ready) return Promise.resolve(ready);

  return new Promise((resolve, reject) => {
    const found = document.querySelector<HTMLScriptElement>('script[data-turnstile]');
    const script = found ?? document.createElement('script');
    const finish = () => {
      const started = Date.now();
      const tick = () => {
        const api = turnstileApi();
        if (api) resolve(api);
        else if (Date.now() - started > 5000) reject(new Error('Turnstile did not start.'));
        else requestAnimationFrame(tick);
      };
      tick();
    };
    script.addEventListener('error', () => reject(new Error('Turnstile could not be loaded.')), {
      once: true,
    });
    script.addEventListener('load', finish, { once: true });
    if (!found) {
      script.src = TURNSTILE_SCRIPT;
      script.async = true;
      script.dataset.turnstile = 'true';
      document.head.appendChild(script);
    } else if (turnstileApi()) {
      finish();
    }
  });
}

const TurnstileField = memo(
  forwardRef<TurnstileHandle, { siteKey: string; onToken: (token: string) => void }>(
    function TurnstileField({ siteKey, onToken }, ref) {
      const hostRef = useRef<HTMLDivElement>(null);
      const widgetId = useRef<string | undefined>(undefined);
      const onTokenRef = useRef(onToken);
      const [loadError, setLoadError] = useState('');
      onTokenRef.current = onToken;

      useImperativeHandle(ref, () => ({
        reset() {
          const api = turnstileApi();
          if (widgetId.current && api) api.reset(widgetId.current);
        },
      }));

      useEffect(() => {
        const host = hostRef.current;
        if (!host || !siteKey) return;
        let cancelled = false;

        loadTurnstile()
          .then((api) => {
            if (cancelled || !hostRef.current || widgetId.current) return;
            widgetId.current = api.render(hostRef.current, {
              sitekey: siteKey,
              callback: (next) => onTokenRef.current(next),
              'expired-callback': () => onTokenRef.current(''),
              'error-callback': () => onTokenRef.current(''),
            });
          })
          .catch(() => {
            if (!cancelled) setLoadError('The verification check could not be loaded. Refresh and try again.');
          });

        return () => {
          cancelled = true;
          const api = turnstileApi();
          if (widgetId.current && api) api.remove(widgetId.current);
          widgetId.current = undefined;
        };
      }, [siteKey]);

      return (
        <div className="contact-turnstile">
          {loadError && <p className="alert alert-error">{loadError}</p>}
          <div ref={hostRef} />
        </div>
      );
    },
  ),
);

export default TurnstileField;
