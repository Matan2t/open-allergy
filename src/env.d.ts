/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly PUBLIC_TURNSTILE_SITE_KEY?: string;
  /** `true` shows the checkout part of the order form (staging until ordering opens). */
  readonly PUBLIC_ORDERING?: string;
}

declare module '*.css';

declare module '*.yaml' {
  const data: unknown;
  export default data;
}
