import { useRef, useState } from 'react';
import PhoneInput, { isValidPhoneNumber, type Value } from 'react-phone-number-input';
import flags from 'react-phone-number-input/flags';
import 'react-phone-number-input/style.css';
import TurnstileField, { type TurnstileHandle } from './TurnstileField';
import { useVisitorCountry } from './useVisitorCountry';

type Status =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'success' }
  | { kind: 'error'; message: string };

const NOT_CONFIGURED_MESSAGE =
  'The contact form is not enabled on this deployment yet. Please open a GitHub issue instead.';
const RATE_LIMIT_MESSAGE = 'Too many attempts. Wait about 10 seconds and try again.';

interface Props {
  siteKey: string;
}

export default function ContactForm({ siteKey }: Props) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country] = useVisitorCountry();
  const [phone, setPhone] = useState<Value>();
  const [message, setMessage] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const turnstileRef = useRef<TurnstileHandle>(null);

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
