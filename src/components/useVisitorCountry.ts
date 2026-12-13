import { useEffect, useState } from 'react';
import { isSupportedCountry, type Country } from 'react-phone-number-input';

function countryFromLocale(): Country | undefined {
  try {
    const region = new Intl.Locale(navigator.language).region;
    if (region && isSupportedCountry(region)) return region;
  } catch {
    // A missing or unusual locale still leaves the country list usable.
  }
  return undefined;
}

/** The visitor's likely country: the browser locale first, then Cloudflare's /api/country. */
export function useVisitorCountry(): [Country | undefined, (country: Country | undefined) => void] {
  const [country, setCountry] = useState<Country | undefined>();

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

  return [country, setCountry];
}
