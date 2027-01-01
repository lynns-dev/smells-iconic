import React from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { CartProvider, useCart } from '../lib/useCart';
import { loadPixel, fbTrack, setBrowserAdsOptOut, enforcePixelPreference } from '../lib/fbPixel';
import { adsPreference, adsConsentId, syncAdsPreference } from '../lib/adsPreference';
import { canRecordClarityUrl, exitClarityDocument, loadClarity } from '../lib/clarity';
import { captureAttribution, fbcToSync, markFbcSynced, getStoredAttribution, describeTrafficSource } from '../lib/attribution';
import { getSessionId, getVisitorId } from '../lib/session';
import { firstTimeThisSession } from '../lib/funnelTracking';

import { getCheckoutStage } from '../lib/checkoutStage';
import { IDLE_LIMIT_MS } from '../lib/presence';

const HEARTBEAT_MS = 10000;

// Fire-and-forget analytics pings live here (inside CartProvider, so it can
// read cart-open state) rather than duplicated across every page.
function Tracking() {
  const router = useRouter();
  const cart = useCart();
  const lastActivityRef = React.useRef(Date.now());
  const sessionIdRef = React.useRef(null);
  const journeyRef = React.useRef({ path: null, scrollPct: 0, field: null, sentSig: null });
  // Birthday inputs stay out of page-view, field-focus and recording setup.
  const isAdmin = router.pathname.startsWith('/admin') || router.pathname === '/birthday';

  React.useEffect(() => {
    sessionIdRef.current = getSessionId();
    if (!isAdmin) syncAdsPreference();
  }, []);

  // Don't compete with initial storefront rendering or express pay.
  React.useEffect(() => {
    if (!router.isReady || isAdmin) return;
    const id = window.requestIdleCallback
      ? window.requestIdleCallback(loadClarity, { timeout: 1800 })
      : window.setTimeout(loadClarity, 400);
    return () => window.cancelIdleCallback ? window.cancelIdleCallback(id) : window.clearTimeout(id);
  }, [router.isReady, router.asPath, isAdmin]);

  React.useEffect(() => {
    router.events.on('routeChangeStart', exitClarityDocument);
    router.events.on('hashChangeStart', exitClarityDocument);
    return () => {
      router.events.off('routeChangeStart', exitClarityDocument);
      router.events.off('hashChangeStart', exitClarityDocument);
    };
  }, [router.events]);

  // fbTrack initializes the pixel if needed; send one PageView per route,
  // after the route is ready, including direct product and checkout landings.
  const lastPixelPage = React.useRef(null);
  React.useEffect(() => {
    if (isAdmin) { lastPixelPage.current = null; return; }
    if (!router.isReady || lastPixelPage.current === router.asPath) return;
    if (!loadPixel()) return;
    lastPixelPage.current = router.asPath;
    fbTrack('PageView');
  }, [router.asPath, router.isReady, isAdmin]);

  // Which ad/campaign brought this visitor in — captured on every page load
  // so a landing page deep in the site (not just "/") still gets credit.
  React.useEffect(() => {
    if (isAdmin) return;
    syncAdsPreference();
    enforcePixelPreference();
    captureAttribution();
  }, [router.asPath, isAdmin]);

  React.useEffect(() => {
    // Admin pages aren't store visits — they'd count the owner as traffic.
    if (isAdmin) return;
    // The Meta click ID, once per visit, so the server can re-issue the _fbc
    // cookie with a lifetime the browser will honor (lib/metaClickId.js).
    // Runs after captureAttribution above, so a fresh ad click is included.
    const fbc = !adsConsentId() ? null : fbcToSync();
    // Once per visit: the landing page with every URL parameter and the
    // referrer, for admin's Visitors tab.
    const visit = !isAdmin && firstTimeThisSession('visit') ? {
      landing: window.location.pathname,
      params: Object.fromEntries([...new URLSearchParams(window.location.search)].filter(([key]) => /^(utm_|campaign_name$|adset_name$|ad_name$)/.test(key))),
      referrer: document.referrer || null,
    } : null;
    fetch('/api/track/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'pageview', adsConsentId: adsConsentId(), sessionId: getSessionId(), visitorId: getVisitorId(), path: window.location.pathname, ...(fbc ? { fbc } : {}), ...(visit ? { visit } : {}) }),
      keepalive: true,
    }).then((r) => { if (fbc && r.ok) markFbcSynced(fbc); }).catch(() => {});
  }, [router.asPath]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    const currentStage = () => {
      if (router.pathname === '/success') return 'purchased';
      if (router.pathname === '/checkout') return getCheckoutStage() || 'checkout';
      if (cart.open) return 'cart_open';
      return 'browsing';
    };

    // For admin's Visitors tab: the page they're on, how far down it they've
    // scrolled (deepest point), and the last form field they typed into —
    // sent only when one of those changes.
    const touch = () => {
      const t = journeyRef.current;
      // The first ping on a new page can run before the scroll tracker below
      // has noted the page, so read the path directly.
      if (t.path !== window.location.pathname) { t.path = window.location.pathname; t.scrollPct = 0; t.field = null; }
      const sig = `${t.path}|${t.scrollPct}|${t.field}`;
      if (sig === t.sentSig) return undefined;
      t.sentSig = sig;
      return { path: t.path, scrollPct: t.scrollPct, field: t.field };
    };

    const sendHeartbeat = () => {
      // An open admin tab isn't a live shopper.
      if (!sessionIdRef.current || isAdmin || document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivityRef.current > IDLE_LIMIT_MS) return;
      const changedTouch = touch();
      const { source, campaign } = describeTrafficSource(getStoredAttribution(), document.referrer);
      const { path, scrollPct, field } = journeyRef.current;
      fetch('/api/track/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionIdRef.current, visitorId: getVisitorId(), stage: currentStage(), touch: changedTouch, presence: { path, scrollPct, activeField: field, source, campaign } }),
        keepalive: true,
      }).catch(() => {});
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, HEARTBEAT_MS);
    const markActive = () => { lastActivityRef.current = Date.now(); };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      markActive();
      sendHeartbeat();
    };
    const activityEvents = ['pointerdown', 'keydown', 'scroll', 'input'];
    activityEvents.forEach((event) => window.addEventListener(event, markActive, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      activityEvents.forEach((event) => window.removeEventListener(event, markActive));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [router.pathname, cart.open, isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  // Deepest scroll on the current page, and the last field typed into.
  React.useEffect(() => {
    if (isAdmin) return undefined;
    const t = journeyRef.current;
    if (t.path !== window.location.pathname) {
      t.path = window.location.pathname;
      t.scrollPct = 0;
      t.field = null;
    }
    const onScroll = () => {
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = doc.scrollHeight <= window.innerHeight ? 100 : Math.round((window.scrollY / max) * 100);
      if (pct > t.scrollPct) t.scrollPct = Math.min(100, pct);
    };
    const fieldLabel = (el) => {
      if (!el) return null;
      if (el.tagName === 'IFRAME') return el.closest('#square-card-container') ? 'Card details' : null;
      if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.type === 'checkbox' || el.type === 'radio') return null;
      return el.getAttribute('aria-label') || el.placeholder || (el.tagName === 'SELECT' ? el.options?.[0]?.text : null) || el.name || null;
    };
    const onField = (e) => { const label = fieldLabel(e.target); if (label) t.field = label; };
    // Focus moving into the card form's iframe only shows up as the window
    // losing focus with the iframe as the active element.
    const onBlur = () => setTimeout(() => { const label = fieldLabel(document.activeElement); if (label) t.field = label; }, 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('focusin', onField);
    document.addEventListener('input', onField);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('focusin', onField);
      document.removeEventListener('input', onField);
      window.removeEventListener('blur', onBlur);
    };
  }, [router.asPath, isAdmin]);

  return null;
}

function AdsChoice() {
  const router = useRouter();
  const [choice, setChoice] = React.useState('loading');
  React.useEffect(() => { setChoice(adsPreference()); const onStorage = () => { syncAdsPreference(); enforcePixelPreference(); setChoice(adsPreference()); }; window.addEventListener('storage',onStorage); return () => window.removeEventListener('storage',onStorage); }, []);
  if (choice !== 'unknown' || /^\/(admin|checkout|success|stripe-return|afterpay|birthday|privacy|unsubscribe)(\/|$)/.test(router.pathname)) return null;
  const choose = off => { if (setBrowserAdsOptOut(off)) { setChoice(adsPreference()); if (!off) { captureAttribution(); fbTrack('PageView'); } } };
  return <aside aria-label="Advertising privacy choices" style={{ padding: '10px 18px', textAlign: 'center', background: '#f8f7f0', borderBottom: '1px solid #ddd', fontSize: 13 }}>
    Optional Meta advertising measurement. <a href="/privacy">Privacy details</a>{' '}
    <button onClick={() => choose(false)} type="button">Allow</button>{' '}
    <button onClick={() => choose(true)} type="button">Decline</button>
  </aside>;
}

export default function App({ Component, pageProps }) {
  const router = useRouter();

  return (
    <CartProvider>
      {/* Default browser-tab title; pages with their own (product pages,
          policies, admin) override it via the same key. */}
      <Head>
        <title key="title">Smells Iconic — Smell like the main character</title>
        {router.pathname === '/checkout' && process.env.NEXT_PUBLIC_STRIPE_CHECKOUT_ENABLED === 'true' && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY && (
          <>
            <link rel="preconnect" href="https://js.stripe.com" crossOrigin="anonymous" />
            <link rel="preconnect" href="https://b.stripecdn.com" crossOrigin="anonymous" />
            <link rel="preload" as="script" href="https://js.stripe.com/endive/stripe.js" />
          </>
        )}
      </Head>
      <Tracking />
      <AdsChoice />
      <div key={router.asPath} className={`page-fade ${router.pathname.startsWith('/admin') || ['/checkout','/success','/stripe-return','/birthday'].includes(router.pathname) ? '' : 'storefront-ivory'}`}
        data-clarity-mask={canRecordClarityUrl(router.asPath, 'https://www.smellsiconic.com') ? undefined : 'true'}>
        <Component {...pageProps} />
      </div>
      <style jsx global>{`
        .storefront-ivory { background: #F8F7F0; min-height: 100vh; }
        .page-fade {
          animation: page-fade-in 0.28s ease both;
        }
        @keyframes page-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
          .page-fade { animation: none; }
        }
      `}</style>
    </CartProvider>
  );
}
