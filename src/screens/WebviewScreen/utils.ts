const isWebUrl = (url: URL) =>
  url.protocol === 'http:' || url.protocol === 'https:';

// "example.com:8080" also starts with "<letters>:", so a prefix followed by a
// port number is a host, not a scheme.
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

/**
 * Parses what was typed in the address bar. A bare host is assumed to be
 * https; anything that does not end up as an http(s) URL is rejected.
 */
export const parseAddress = (input: string): string | undefined => {
  const trimmed = input.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const url = new URL(SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`);
    return isWebUrl(url) && url.hostname ? url.href : undefined;
  } catch {
    return undefined;
  }
};

const siteHost = (url: string) => {
  try {
    const parsed = new URL(url);
    return isWebUrl(parsed) ? parsed.hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
};

/**
 * Whether `url` is on one of `sites`, or a subdomain of one. "www." is ignored
 * on both sides, as sources often link between the bare and www host.
 */
export const isOnSite = (url: string, sites: (string | undefined)[]) => {
  const host = siteHost(url);
  return (
    !!host &&
    sites.some(site => {
      const allowed = site ? siteHost(site) : '';
      return !!allowed && (host === allowed || host.endsWith(`.${allowed}`));
    })
  );
};
