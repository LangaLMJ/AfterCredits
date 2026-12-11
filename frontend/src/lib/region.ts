/** Rough timezone → country map, used only when the browser language has no region. */
const TIMEZONE_COUNTRY: Record<string, string> = {
  "Africa/Johannesburg": "ZA",
  "Africa/Lagos": "NG",
  "Africa/Nairobi": "KE",
  "Africa/Cairo": "EG",
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Paris": "FR",
  "Europe/Berlin": "DE",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL",
  "Europe/Stockholm": "SE",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Mexico_City": "MX",
  "America/Sao_Paulo": "BR",
  "America/Argentina/Buenos_Aires": "AR",
  "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR",
  "Asia/Kolkata": "IN",
  "Asia/Singapore": "SG",
  "Asia/Manila": "PH",
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
  "Pacific/Auckland": "NZ",
};

const FALLBACK_COUNTRY = "US";

/** Best guess at the user's country: browser language region (en-ZA → ZA), then timezone. */
export function detectCountry(): string {
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const lang of languages) {
    try {
      const region = new Intl.Locale(lang).region;
      if (region && /^[A-Z]{2}$/.test(region)) return region;
    } catch {
      // ignore malformed language tags
    }
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return TIMEZONE_COUNTRY[timeZone] ?? FALLBACK_COUNTRY;
}

const regionNames = new Intl.DisplayNames(undefined, { type: "region" });

export function countryName(code: string): string {
  return regionNames.of(code) ?? code;
}

/** Countries offered in the "Change region" select, sorted by name. */
export function countryOptions(include?: string): { code: string; name: string }[] {
  const codes = new Set(Object.values(TIMEZONE_COUNTRY));
  if (include) codes.add(include);
  return [...codes]
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
