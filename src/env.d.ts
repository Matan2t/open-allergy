/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly PUBLIC_TURNSTILE_SITE_KEY?: string;
}

declare module '*.yaml' {
  const data: unknown;
  export default data;
}
