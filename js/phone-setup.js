// Connecting someone else's phone: the pages the owner is sent to, and the app's own address.
// Pure. Each phone gets a key of its own, made by the owner of the private repository, so that
// one phone can be taken away without touching the others. GitHub does not let a key of this
// kind reach a repository its maker does not own, so the other person cannot make it themself.

/** The name the new key starts with on GitHub's page. GitHub allows 40 characters. */
export const PHONE_KEY_NAME = 'Car records, another phone';

/** The page that makes a key for a phone, and the page that lists every key. They name no account. */
export function phoneLinks() {
  return {
    key: 'https://github.com/settings/personal-access-tokens/new?name=' + encodeURIComponent(PHONE_KEY_NAME).replace(/%20/g, '+') + '&expires_in=none&contents=write',
    keys: 'https://github.com/settings/personal-access-tokens',
  };
}

/**
 * The address the app is opened at, with nothing after it: what is typed or sent to the other
 * phone. '' when `href` is not a web address.
 */
export function appAddress(href) {
  let url;
  try { url = new URL(href); } catch { return ''; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  return url.origin + url.pathname.replace(/[^/]*$/, '');
}
