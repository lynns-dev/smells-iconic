// Smells Iconic's Microsoft Clarity project. This ID is public in the tag.
export const CLARITY_PROJECT_ID = 'zs1rvbgrt5';
const hosts = new Set(['www.smellsiconic.com', 'smellsiconic.com']);
const paths = /^(?:\/(?:shop|checkout|shipping|returns|terms)?\/?|\/product\/[a-z0-9-]+\/?)$/i;
const attribution = /^(?:utm_(?:source|medium|campaign|id|term|content|source_platform)|fbclid|gclid|msclkid|ttclid)$/i;
const safeValue = /^[a-z0-9.:_+| /(){}-]{0,220}$/i;

// Only public shopping pages and ordinary campaign parameters may be
// recorded. Never include admin, order receipts, or provider-return URLs.
export function canRecordClarityUrl(href, origin) {
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin || !paths.test(url.pathname)) return false;
    if (url.hash && !/^#[a-z0-9_-]{1,60}$/i.test(url.hash)) return false;
    return Array.from(url.searchParams).every(([key, value]) =>
      (attribution.test(key) && safeValue.test(value)) ||
      (url.pathname === '/checkout' && key === 'payment_error' && value === '1') ||
      (key === 'restore' && /^(?:[a-z0-9-]+:[1-9][0-9]?(?:,|$)){1,12}$/i.test(value))
    );
  } catch { return false; }
}

export function clarityTagRequested() {
  return Boolean(document.getElementById('si-clarity-tag'));
}

export function loadClarity() {
  if (typeof window === 'undefined' || !hosts.has(location.hostname) ||
      navigator.globalPrivacyControl || navigator.doNotTrack === '1' ||
      !canRecordClarityUrl(location.href, location.origin) || window.clarity || clarityTagRequested()) return;
  // Don't send a full private previous URL when the browser exposes a
  // same-origin referrer containing order, contact or payment parameters.
  if (document.referrer) {
    const previous = new URL(document.referrer);
    if (previous.origin === location.origin && !canRecordClarityUrl(previous.href, location.origin) &&
        (previous.search || previous.hash)) return;
  }
  window.clarity = function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
  // We do not have an analytics opt-in banner. Never claim consent or ask
  // Clarity to set advertising or analytics storage on this deployment.
  window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
  const script = document.createElement('script');
  script.id = 'si-clarity-tag';
  script.async = true;
  script.referrerPolicy = 'origin';
  script.src = 'https://www.clarity.ms/tag/' + CLARITY_PROJECT_ID;
  document.head.appendChild(script);
}

// Clarity lives for the lifetime of a document, not a Next.js page.
// A private destination must get a fresh document even if the tag has
// only been requested and hasn't executed yet. Public checkout SPA
// navigation and the two in-page checkout steps are left alone.
export function exitClarityDocument(href) {
  const { origin, href: current } = window.location;
  if (!clarityTagRequested() || canRecordClarityUrl(href, origin)) return;
  try { window.clarity?.('stop'); } catch { /* navigation is the boundary */ }
  const target = new URL(href, origin).href;
  if (target === current) window.location.reload();
  else window.location.assign(target);
  const error = new Error('Opening an unrecorded page in a new document.');
  error.cancelled = true;
  throw error;
}
