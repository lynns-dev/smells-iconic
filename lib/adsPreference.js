// The shop's advertising choice is not a newsletter or SMS subscription.
// Unknown, denied, storage unavailable, browser privacy signals: no permission.
const PREFERENCE = 'si-browser-ads-opt-out';
const GRANT = 'si-meta-ads-grant';
export function adsPreference() {
  if (typeof window === 'undefined') return 'unknown';
  const nav = window.navigator;
  if (nav?.globalPrivacyControl === true || nav?.doNotTrack === '1' || window.doNotTrack === '1') return 'denied';
  try {
    const choice = window.localStorage.getItem(PREFERENCE);
    return choice === '0' ? 'allowed' : choice === '1' ? 'denied' : 'unknown';
  } catch { return 'denied'; }
}
export function adsConsentId() {
  if (adsPreference() !== 'allowed') return null;
  try { return window.localStorage.getItem(GRANT) || null; } catch { return null; }
}
export function syncAdsPreference() {
  try {
    if (adsPreference() === 'denied' && window.localStorage.getItem(PREFERENCE) === '0') window.localStorage.setItem(PREFERENCE,'1');
    const id = window.localStorage.getItem(GRANT);
    if (!id) return;
    fetch('/api/track/ads-preference', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, allowed: adsPreference() === 'allowed' }), keepalive: true,
    }).catch(() => {});
  } catch { /* A privacy/storage failure must not block ordering. */ }
}
export function setAdsPreference(off) {
  if (typeof window === 'undefined') return false;
  try {
    if (off) {
      window.localStorage.setItem(PREFERENCE, '1');
      syncAdsPreference();
      try {
        window.localStorage.removeItem('si-meta-click');
        window.sessionStorage.removeItem('si-fbc-synced');
        for (const name of ['_fbp','_fbc']) {
          document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
          document.cookie = `${name}=; Max-Age=0; Path=/; Domain=.smellsiconic.com; SameSite=Lax`;
        }
      } catch {}
    } else {
      if (window.navigator?.globalPrivacyControl === true || window.navigator?.doNotTrack === '1' || window.doNotTrack === '1') return false;
      // New authorization gets a new identifier. Previous revoked orders
      // must not regain permission just because someone later allows ads.
      if (adsPreference() !== 'allowed' || !adsConsentId()) {
        window.localStorage.setItem(GRANT, window.crypto.randomUUID());
      }
      window.localStorage.setItem(PREFERENCE,'0');
      syncAdsPreference();
    }
    return true;
  } catch { return false; }
}
