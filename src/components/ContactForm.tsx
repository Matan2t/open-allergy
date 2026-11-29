import { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from 'react';
import PhoneInput, {
  isSupportedCountry,
  isValidPhoneNumber,
  type Country,
  type Value,
} from 'react-phone-number-input';
import flags from 'react-phone-number-input/flags';
import 'react-phone-number-input/style.css';

type Status =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'success' }
  | { kind: 'error'; message: string };

const NOT_CONFIGURED_MESSAGE =
  'The contact form is not enabled on this deployment yet. Please open a GitHub issue instead.';
const RATE_LIMIT_MESSAGE = 'Too many attempts. Wait about 10 seconds and try again.';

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

interface TurnstileHandle {
  reset: () => void;
}

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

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

function turnstileApi(): TurnstileApi | undefined {
  return (window as Window & { turnstile?: TurnstileApi }).turnstile;
}

function countryFromLocale(): Country | undefined {
  try {
    const region = new Intl.Locale(navigator.language).region;
    if (region && isSupportedCountry(region)) return region;
  } catch {
    // A missing or unusual locale still leaves the country list usable.
  }
  return undefined;
}

interface Props {
  siteKey: string;
}

export default function ContactForm({ siteKey }: Props) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState<Country | undefined>();
  const [phone, setPhone] = useState<Value>();
  const [message, setMessage] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const turnstileRef = useRef<TurnstileHandle>(null);

  useEffect(() => {
    const localeCountry = countryFromLocale();
    if (localeCountry) setCountry(localeCountry);

    let ignore = false;
    fetch('/api/country')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { country?: string } | null) => {
        if (ignore || !data?.country || !isSupportedCountry(data.country)) return;
        setCountry(data.country);
      })
      .catch(() => {
        // Locale remains the estimate when this copy of the site has no country hint.
      });

    return () => {
      ignore = true;
    };
  }, []);

  function resetWidget() {
    setToken('');
    turnstileRef.current?.reset();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!phone || !isValidPhoneNumber(phone)) {
      setStatus({ kind: 'error', message: 'Enter a valid phone number.' });
      return;
    }
    if (!token) {
      setStatus({ kind: 'error', message: 'Complete the verification check and try again.' });
      return;
    }

    setStatus({ kind: 'submitting' });
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          phone,
          message,
          oa_hp: honeypot,
          turnstileToken: token,
        }),
      });

      const raw = await response.text();
      let data: { ok?: boolean; error?: string } | null = null;
      if (raw) {
        try {
          data = JSON.parse(raw) as { ok?: boolean; error?: string };
        } catch {
          data = null;
        }
      }

      resetWidget();

      if (!data || typeof data !== 'object') {
        setStatus({ kind: 'error', message: RATE_LIMIT_MESSAGE });
        return;
      }
      if (response.status === 503) {
        setStatus({ kind: 'error', message: NOT_CONFIGURED_MESSAGE });
        return;
      }
      if (!response.ok || !data.ok) {
        setStatus({
          kind: 'error',
          message: data.error ?? 'Could not send your message. Please try again later.',
        });
        return;
      }

      setName('');
      setEmail('');
      setPhone(undefined);
      setMessage('');
      setStatus({ kind: 'success' });
    } catch {
      resetWidget();
      setStatus({
        kind: 'error',
        message: 'Could not send your message. Please try again later.',
      });
    }
  }

  return (
    <form className="order-form contact-form" onSubmit={handleSubmit}>
      {status.kind === 'success' && (
        <p className="alert alert-success">Thanks. Your message was sent.</p>
      )}
      {status.kind === 'error' && <p className="alert alert-error">{status.message}</p>}

      <label className="field">
        Name
        <input
          type="text"
          name="name"
          autoComplete="name"
          required
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>

      <label className="field">
        Email
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>

      <label className="field">
        Phone
        <PhoneInput
          international
          flags={flags}
          defaultCountry={country}
          value={phone}
          onChange={setPhone}
          limitMaxLength
          countryCallingCodeEditable={false}
          numberInputProps={{ name: 'phone', required: true, autoComplete: 'tel' }}
        />
      </label>

      <label className="field">
        Message
        <textarea
          name="message"
          required
          maxLength={4000}
          rows={6}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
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
            onChange={(event) => setHoneypot(event.target.value)}
          />
        </label>
      </div>

      <TurnstileField ref={turnstileRef} siteKey={siteKey} onToken={setToken} />

      <p className="price-note">
        Your message is emailed to the project inbox and is not stored on the site.
      </p>

      <button type="submit" className="btn btn-primary" disabled={status.kind === 'submitting'}>
        {status.kind === 'submitting' ? 'Sending…' : 'Send message'}
      </button>
    </form>
  );
}
