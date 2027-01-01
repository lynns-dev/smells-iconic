import LiveShopChatAdmin from '../../components/LiveShopChatAdmin';
import React from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { PRODUCTS } from '../../lib/products';
import { parseCsv } from '../../lib/csv';
import { T, S } from '../../lib/adminTheme';
import { orderLabel as orderNo } from '../../lib/orderNumbers';
import { EMAIL_TYPE_LABELS, orderEmailLog } from '../../lib/emailLog';
import AdminFonts from '../../components/AdminFonts';
import AdminNavIcon from '../../components/AdminNavIcon';
import AbandonedSmsButton from '../../components/AbandonedSmsButton';
import CartFunnelReport from '../../components/CartFunnelReport';
import HourlyConversion from '../../components/HourlyConversion';
import AdminInbox from '../../components/AdminInbox';
import PathsTree from '../../components/PathsTree';


function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

// Flexible header matching — review export files from different platforms
// (Judge.me, Loox, Yotpo, Stamped, ...) all name these columns differently.
// No "product" entry: which product a CSV belongs to is now chosen once in
// the admin UI before upload, rather than matched per-row from a column.
const FIELD_ALIASES = {
  rating: ['rating', 'stars', 'score'],
  text: ['text', 'review', 'body', 'content', 'review_text', 'review_body', 'comment'],
  author: ['author', 'name', 'reviewer', 'reviewer_name', 'customer', 'customer_name'],
};

function pickField(row, key) {
  for (const alias of FIELD_ALIASES[key]) {
    if (row[alias] !== undefined && row[alias] !== '') return row[alias];
  }
  return '';
}

const LIVE_POLL_MS = 5000;
// Dashboard date range: [key, picker label, phrase used in card titles].
const DASH_RANGES = [
  ['today', 'Today', 'today'],
  ['yesterday', 'Yesterday', 'yesterday'],
  ['7d', 'Last 7 days', 'last 7 days'],
  ['30d', 'Last 30 days', 'last 30 days'],
];
const rangePhrase = (range) => DASH_RANGES.find(([k]) => k === range)?.[2] || 'today';
const STAGE_LABELS = {
  browsing: 'Browsing',
  cart_open: 'Cart open',
  checkout: 'At checkout',
  checkout_shipping: 'Checkout — Shipping',
  checkout_payment: 'Checkout — Payment',
  purchased: 'Just purchased',
};
const STAGE_ORDER = Object.keys(STAGE_LABELS);
function pageLabel(path) {
  if (!path) return 'Unknown page';
  if (path === '/') return 'Home';
  return path;
}
const EMPTY_ACTIVITY = { counts: { addtocart: 0, checkout_start: 0, purchase: 0, revenue: 0 }, buckets: [], recent: [] };
const ACTIVITY_LABELS = {
  addtocart: 'Added to cart',
  checkout_start: 'Started checkout',
  purchase: 'Purchased',
};

function timeAgo(ts) {
  const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

const countryNames = typeof Intl !== 'undefined' && Intl.DisplayNames
  ? new Intl.DisplayNames(['en'], { type: 'region' })
  : null;

function countryFlag(code) {
  if (!code || code === 'XX' || code.length !== 2) return '🌐';
  const codePoints = [...code.toUpperCase()].map((c) => 0x1f1e6 - 65 + c.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

function countryName(code) {
  if (!code || code === 'XX') return 'Unknown';
  try {
    return countryNames?.of(code) || code;
  } catch {
    return code;
  }
}

// Which ad/campaign brought the buyer in, from whatever was captured at
// their first click-through (lib/attribution.js). Falls back to the raw
// click id if a platform's utm params weren't present, since fbclid/gclid
// alone still proves the visit came from a paid click.
function attributionSource(order) {
  const { source, campaign } = trackedSource(order);
  const said = order.attribution?.heardFrom;
  return { source, campaign: said ? [campaign, `said: ${said}`].filter(Boolean).join(' · ') : campaign };
}

function trackedSource(order) {
  const attr = order.attribution;
  if (!attr) return { source: 'Direct / organic', campaign: null };
  if (attr.utm_source) return { source: attr.utm_source, campaign: attr.utm_campaign || null };
  if (attr.fbclid) return { source: 'Facebook/Instagram ad', campaign: null };
  if (attr.gclid) return { source: 'Google ad', campaign: null };
  return { source: 'Direct / organic', campaign: null };
}

export default function AdminDashboard() {
  const router = useRouter();
  const [dashboardData, setDashboard] = React.useState(null);
  const [dashRange, setDashRange] = React.useState('today');
  const dashboard = dashboardData?.range === dashRange ? dashboardData : null;
  const [live, setLive] = React.useState({ count: 0, byStage: {}, byCountry: {}, visitors: [], activity: EMPTY_ACTIVITY });
  const [reviews, setReviews] = React.useState([]);
  const [reviewsLoading, setReviewsLoading] = React.useState(true);
  const [importForm, setImportForm] = React.useState({ productId: PRODUCTS[0]?.id || '', rating: 5, text: '', author: '' });
  const [importMessage, setImportMessage] = React.useState('');
  const [csvProductId, setCsvProductId] = React.useState(PRODUCTS[0]?.id || '');
  const [csvStatus, setCsvStatus] = React.useState('idle'); // idle | processing
  const [csvSummary, setCsvSummary] = React.useState(null);
  const [discounts, setDiscounts] = React.useState([]);
  const [discountForm, setDiscountForm] = React.useState({ code: '', type: 'percent', value: 10 });
  const [discountFormMessage, setDiscountFormMessage] = React.useState('');
  const [notifStatus, setNotifStatus] = React.useState('unsupported'); // unsupported | denied | off | on | busy
  const [notifMessage, setNotifMessage] = React.useState('');
  const [tab, setTab] = React.useState('dashboard');
  // The chosen section rides in the URL (#orders) so a refresh keeps it.
  React.useEffect(() => {
    const fromHash = window.location.hash.replace('#', '');
    if (ADMIN_TABS.some(([k]) => k === fromHash)) setTab(fromHash);
  }, []);
  // Bumped whenever the admin should pull fresh data: picking a section
  // (even the one already open), and coming back to the admin — opening the
  // home-screen app, switching back to the browser tab, or the phone
  // waking it up. Every section reloads when it changes.
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [updatedAt, setUpdatedAt] = React.useState(null);
  const lastRefreshRef = React.useRef(0);
  const refresh = React.useCallback(() => {
    // focus + visibilitychange (+ pageshow) usually fire together.
    if (Date.now() - lastRefreshRef.current < 1500) return;
    lastRefreshRef.current = Date.now();
    setRefreshKey((k) => k + 1);
  }, []);
  React.useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const onPageShow = (e) => { if (e.persisted) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [refresh]);

  const selectTab = (key) => {
    lastRefreshRef.current = 0;
    refresh();
    setTab(key);
    window.history.replaceState(null, '', `#${key}`);
    window.scrollTo(0, 0);
  };


  React.useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    navigator.serviceWorker.register('/sw.js').then(async (registration) => {
      const existing = await registration.pushManager.getSubscription();
      if (existing) setNotifStatus('on');
      else if (Notification.permission === 'denied') setNotifStatus('denied');
      else setNotifStatus('off');
    }).catch(() => setNotifStatus('unsupported'));
  }, []);

  const handleEnableNotifications = async () => {
    setNotifMessage('');
    setNotifStatus('busy');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setNotifStatus(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
      });
      await fetch('/api/admin/push-subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });
      setNotifStatus('on');
      setNotifMessage('Notifications enabled on this device.');
    } catch (err) {
      setNotifStatus('off');
      setNotifMessage(err.message || 'Could not enable notifications.');
    }
  };

  const handleDisableNotifications = async () => {
    setNotifStatus('busy');
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await fetch('/api/admin/push-unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setNotifStatus('off');
      setNotifMessage('Notifications turned off on this device.');
    } catch (err) {
      setNotifStatus('on');
      setNotifMessage(err.message || 'Could not disable notifications.');
    }
  };

  // quiet: a background refresh keeps the current list on screen instead
  // of flashing "Loading…".
  const loadReviews = React.useCallback((quiet) => {
    if (quiet !== true) setReviewsLoading(true);
    fetch('/api/admin/reviews')
      .then((r) => r.json())
      .then((data) => setReviews(data.reviews || []))
      .finally(() => setReviewsLoading(false));
  }, []);

  const loadDiscounts = React.useCallback(() => {
    fetch('/api/admin/discounts').then((r) => r.json()).then((data) => setDiscounts(data.discounts || [])).catch(() => {});
  }, []);

  React.useEffect(() => {
    loadReviews(refreshKey > 0);
    loadDiscounts();
  }, [loadReviews, loadDiscounts, refreshKey]);

  // Covers the initial load, refetching when the dashboard date range
  // changes, and every refresh.
  React.useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/dashboard?range=${dashRange}`, { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => {
        if (!cancelled && d?.range === dashRange) {
          setDashboard(d);
          setUpdatedAt(new Date());
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [dashRange, refreshKey]);

  React.useEffect(() => {
    // Keep the last good data if a poll fails, rather than replacing it with
    // the error body (which used to blank the whole admin page).
    const poll = () => fetch('/api/admin/live')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data && typeof data.count === 'number') setLive({ ...data, visitors: data.visitors || [] }); })
      .catch(() => {});
    poll();
    const interval = setInterval(poll, LIVE_POLL_MS);
    return () => clearInterval(interval);
  }, [refreshKey]);

  const handleDeleteReview = async (productId, reviewId) => {
    if (!confirm('Delete this review?')) return;
    await fetch('/api/admin/reviews', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, reviewId }),
    });
    loadReviews();
  };

  const handleApproveReview = async (productId, reviewId) => {
    await fetch('/api/admin/reviews', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, reviewId, action: 'approve' }),
    });
    loadReviews();
  };

  const pendingReviews = reviews.filter((r) => r.status !== 'approved');
  const [inboxNew, setInboxNew] = React.useState(0);
  const approvedReviews = reviews.filter((r) => r.status === 'approved');

  const handleCsvFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !csvProductId) return;

    setCsvStatus('processing');
    setCsvSummary(null);

    const text = await file.text();
    const rows = parseCsv(text);

    let imported = 0;
    const skipped = [];

    // Sequential on purpose — addReview does a read-then-write against the
    // same KV key per product, so parallel rows for the same product would
    // race and clobber each other.
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rating = Number(pickField(row, 'rating'));
      const text = pickField(row, 'text');
      const author = pickField(row, 'author');

      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        skipped.push({ row: i + 2, reason: `Invalid rating "${pickField(row, 'rating')}"` });
        continue;
      }
      if (!text.trim()) {
        skipped.push({ row: i + 2, reason: 'Missing review text' });
        continue;
      }

      try {
        const res = await fetch('/api/admin/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId: csvProductId, rating, text, author }),
        });
        if (!res.ok) {
          const data = await res.json();
          skipped.push({ row: i + 2, reason: data.error || 'Server rejected this row' });
        } else {
          imported++;
        }
      } catch {
        skipped.push({ row: i + 2, reason: 'Network error' });
      }
    }

    const productName = PRODUCTS.find((p) => p.id === csvProductId)?.name || csvProductId;
    setCsvSummary({ imported, skipped, productName });
    setCsvStatus('idle');
    loadReviews();
  };

  const handleImportSubmit = async (e) => {
    e.preventDefault();
    setImportMessage('');
    const res = await fetch('/api/admin/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...importForm }),
    });
    const data = await res.json();
    if (!res.ok) {
      setImportMessage(data.error || 'Failed to add review.');
      return;
    }
    setImportForm({ productId: importForm.productId, rating: 5, text: '', author: '' });
    setImportMessage('Added.');
    loadReviews();
  };

  const handleAddDiscount = async (e) => {
    e.preventDefault();
    setDiscountFormMessage('');
    const res = await fetch('/api/admin/discounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discountForm),
    });
    const data = await res.json();
    if (!res.ok) {
      setDiscountFormMessage(data.error || 'Failed to add code.');
      return;
    }
    setDiscounts(data.discounts);
    setDiscountForm({ code: '', type: 'percent', value: 10 });
    setDiscountFormMessage('Added.');
  };

  const handleRemoveDiscount = async (code) => {
    if (!confirm(`Remove code "${code}"?`)) return;
    const res = await fetch('/api/admin/discounts', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (res.ok) setDiscounts(data.discounts);
  };

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    router.push('/admin/login');
  };

  return (
    <div className="admin-page" style={{ minHeight: '100vh', background: T.paper }}>
      <Head>
        <title key="title">{`${live.count} live · Smells Iconic Admin`}</title>
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" href="/icon-192.svg" />
        <meta name="theme-color" content={T.ink} />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Smells Iconic Admin" />
      </Head>
      <AdminFonts />

      <div className="admin-shell">
        {/* Sidebar on desktop; a bottom tab bar on phones. */}
        <nav className="admin-nav">
          <div className="admin-brand">Smells Iconic<span>Admin</span></div>
          {ADMIN_TABS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => selectTab(key)} className={`admin-nav-item${tab === key ? ' active' : ''}`} aria-current={tab === key ? 'page' : undefined}>
              <AdminNavIcon name={key} />
              <span className="admin-nav-label">{label}</span>
              {key === 'reviews' && pendingReviews.length > 0 && <span className="admin-nav-badge">{pendingReviews.length}</span>}
              {key === 'inbox' && inboxNew > 0 && <span className="admin-nav-badge">{inboxNew}</span>}
            </button>
          ))}
          {/* Email marketing lives on its own page (pages/admin/email.jsx), same as Anese. */}
          <a href="/admin/email" className="admin-nav-item"><AdminNavIcon name="email" /><span className="admin-nav-label">Email</span></a>
          <a href="/admin/integrations" className="admin-nav-item"><span className="admin-nav-label">ChatGPT connection</span></a>
          <button type="button" onClick={handleLogout} className="admin-nav-item admin-nav-signout">
            <AdminNavIcon name="signout" />
            <span className="admin-nav-label">Sign out</span>
          </button>
        </nav>

        <main className="admin-main">
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '4px 0 24px' }}>
          <h1 className="admin-serif" style={pageTitle}>{ADMIN_TABS.find(([k]) => k === tab)?.[1]}</h1>
          {updatedAt && (
            <span style={{ fontSize: 13, color: T.soft }}>
              Updated {updatedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
          )}
        </div>

        {tab === 'hourly-conversion' && <HourlyConversion refreshKey={refreshKey} />}
        {tab === 'orders' && <OrdersTab refreshKey={refreshKey} />}
        {tab === 'visitors' && <VisitorsTab refreshKey={refreshKey} />}
        {tab === 'live-chat' && <LiveShopChatAdmin />}
        {tab === 'subscribers' && <SubscribersTab refreshKey={refreshKey} />}
        {/* Paths to purchase (components/PathsTree.jsx, lib/journeys.js). */}
        {tab === 'paths' && (
          <Section title="Paths to purchase">
            <PathsTree />
          </Section>
        )}
        {/* Mounted (hidden) on every tab so the nav badge counts new messages. */}
        <div style={{ display: tab === 'inbox' ? 'block' : 'none' }}><AdminInbox onCount={setInboxNew} /></div>

        {tab === 'settings' && (<>

        {/* NOTIFICATIONS */}
        <Section title="Order notifications">
          {notifStatus === 'unsupported' && (
            <p style={{ color: T.soft, fontSize: 14 }}>Push notifications aren't supported in this browser. On iPhone, add this page to your Home Screen first (Share → Add to Home Screen), then open it from there — iOS only allows push notifications for installed home-screen apps.</p>
          )}
          {notifStatus === 'denied' && (
            <p style={{ color: T.soft, fontSize: 14 }}>Notifications are blocked for this site — enable them in your browser/device settings, then reload this page.</p>
          )}
          {(notifStatus === 'off' || notifStatus === 'busy') && (
            <button onClick={handleEnableNotifications} disabled={notifStatus === 'busy'} style={{ ...S.btnFill, opacity: notifStatus === 'busy' ? 0.6 : 1 }}>
              {notifStatus === 'busy' ? 'Working…' : 'Enable notifications on this device'}
            </button>
          )}
          {notifStatus === 'on' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <span style={{ fontSize: 14 }}>Notifications are on for this device.</span>
              <button onClick={handleDisableNotifications} style={S.btnOutline}>Turn off</button>
            </div>
          )}
          {notifMessage && <p style={{ fontSize: 12, color: T.soft, marginTop: 12 }}>{notifMessage}</p>}
        </Section>

        </>)}

        {tab === 'dashboard' && (<>
        {/* DATE RANGE — drives revenue, orders, payment methods and the funnel. */}
        <div role="group" aria-label="Dashboard date range" style={{ ...tabBar, marginBottom: 12, flexWrap: "wrap" }}>
          {DASH_RANGES.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={dashRange === k} style={dashRange === k ? tabActive : tabButton}
              onClick={() => { if (dashRange !== k) { setDashboard(null); setUpdatedAt(null); setDashRange(k); } }}>
              {label}
            </button>
          ))}
        </div>

        {/* TOP STATS */}
        <div className="stat-grid" style={statGrid}>
          <StatCard label={`Revenue ${rangePhrase(dashRange)}`} value={dashboard ? `$${dashboard.revenue.toFixed(2)}` : '—'} />
          <StatCard label={`Orders ${rangePhrase(dashRange)}`} value={dashboard ? dashboard.orderCount : '—'} />
          <StatCard label={`Average order value (AOV) ${rangePhrase(dashRange)}`} value={dashboard && dashboard.orderCount > 0 ? `$${(dashboard.revenue / dashboard.orderCount).toFixed(2)}` : '—'} />
        </div>

        {/* LIVE VIEW — Shopify-style unified live module: big visitor count,
            funnel-stage breakdown as one segmented bar, locations,
            all in one card instead of split across several boxed sections. */}
        <div style={card}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 20, marginBottom: 28 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <span className={live.count > 0 ? 'live-dot' : 'live-dot live-dot-idle'} />
                <span style={{ ...S.label, margin: 0 }}>Live view</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: 56, letterSpacing: '-0.03em', lineHeight: 1 }}>{live.count}</div>
              <div style={{ fontSize: 13, color: T.soft, marginTop: 8 }}>
                {live.count === 0 ? 'No one on the site right now' : `visitor${live.count === 1 ? '' : 's'} on your site right now`}
              </div>
            </div>
            {live.count > 0 && (
              <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }}>
                {Object.entries(STAGE_LABELS).map(([key, label]) => (
                  <div key={key} style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>{live.byStage[key] || 0}</div>
                    <div style={{ fontSize: 12, fontWeight: 500, color: T.soft }}>{label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {live.count === 0 ? (
            <p style={{ color: T.soft, fontSize: 14 }}>Visitor locations and funnel stage will show up here as soon as someone's browsing.</p>
          ) : (
            <>
              <div style={stageBarTrack}>
                {Object.entries(STAGE_LABELS).map(([key], i) => {
                  const val = live.byStage[key] || 0;
                  const pct = (val / live.count) * 100;
                  return pct > 0 ? <div key={key} style={{ ...stageBarSeg, width: `${pct}%`, background: STAGE_BAR_COLORS[i] }} /> : null;
                })}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 28 }}>
              {Object.entries(live.byCountry)
                .sort((a, b) => b[1].count - a[1].count)
                .map(([code, data]) => (
                  <div key={code} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span style={{ fontSize: 18, width: 24, flexShrink: 0 }}>{countryFlag(code)}</span>
                      <span style={{ fontSize: 13, width: 140, flexShrink: 0 }}>{countryName(code)}</span>
                      <div style={{ flex: 1, height: 8, background: T.paper, borderRadius: 999 }}>
                        <div style={{ height: '100%', width: `${(data.count / live.count) * 100}%`, background: T.accent, borderRadius: 999 }} />
                      </div>
                      <span style={{ fontSize: 13, color: T.soft, width: 20, textAlign: 'right', flexShrink: 0 }}>{data.count}</span>
                    </div>
                    {data.cities.length > 0 && (
                      <p style={{ fontSize: 11, color: T.soft, margin: 0, paddingLeft: 36 }}>
                        {data.cities.map((c) => `${c.city} (${c.count})`).join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <p style={{ ...S.label, margin: '28px 0 12px' }}>Who's here right now</p>
              <div>
                <div className="visitor-head-row" style={visitorHeadRow}>
                  <span className="visitor-col-stage">Stage</span>
                  <span className="visitor-col-source">Source</span>
                  <span className="visitor-col-page">Page</span>
                  <span className="visitor-col-field">Typing in</span>
                  <span className="visitor-col-scroll">Scrolled</span>
                  <span className="visitor-col-location">Location</span>
                </div>
                {live.visitors
                  .slice()
                  .sort((a, b) => STAGE_ORDER.indexOf(b.stage) - STAGE_ORDER.indexOf(a.stage) || (b.scrollPct || 0) - (a.scrollPct || 0))
                  .map((v) => {
                    const stageIndex = Math.max(0, STAGE_ORDER.indexOf(v.stage));
                    return (
                      <div key={v.sessionId} className="visitor-row" style={liveVisitorRow}>
                        <span className="visitor-col-stage" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: STAGE_BAR_COLORS[stageIndex], flexShrink: 0 }} />
                          {STAGE_LABELS[v.stage] || v.stage}
                        </span>
                        <span className="visitor-col-source" style={{ color: T.soft }} title={v.campaign || undefined}>
                          {v.source || 'Direct'}{v.campaign && ` · ${v.campaign}`}
                        </span>
                        <span className="visitor-col-page" style={{ fontFamily: 'monospace', fontSize: 12 }} title={v.path || undefined}>
                          {pageLabel(v.path)}
                        </span>
                        <span className="visitor-col-field" style={{ color: v.activeField ? T.ink : T.soft, fontStyle: v.activeField ? 'normal' : 'italic' }}>
                          {v.activeField || '—'}
                        </span>
                        <span className="visitor-col-scroll" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1, height: 6, background: T.paper, maxWidth: 60, borderRadius: 999 }}>
                            <div style={{ height: '100%', width: `${v.scrollPct ?? 0}%`, background: T.accent, borderRadius: 999 }} />
                          </div>
                          <span style={{ color: T.soft, fontSize: 12, flexShrink: 0 }}>{v.scrollPct != null ? `${v.scrollPct}%` : '—'}</span>
                        </span>
                        <span className="visitor-col-location" style={{ color: T.soft }}>
                          {countryFlag(v.country)} {v.city ? `${v.city}, ${v.country}` : countryName(v.country)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </>
          )}

        </div>

        {/* LIVE ACTIVITY */}
        <Section title="Live activity (last 5 minutes)">
          <div style={{ display: 'flex', gap: 32, marginBottom: 24, flexWrap: 'wrap' }}>
            <FunnelStep label="Added to cart" value={live.activity.counts.addtocart} />
            <FunnelStep label="Checkouts started" value={live.activity.counts.checkout_start} />
            <FunnelStep label="Purchases" value={live.activity.counts.purchase} rate={live.activity.counts.revenue > 0 ? `$${live.activity.counts.revenue.toFixed(2)}` : null} />
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 90, marginBottom: 8 }}>
            {live.activity.buckets.map((bucket, i) => {
              const total = bucket.addtocart + bucket.checkout_start + bucket.purchase;
              const barHeight = Math.min(90, total * 14);
              return (
                <div key={i} style={{ flex: 1, height: 90, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
                  {total > 0 ? (
                    <div style={{ height: barHeight, display: 'flex', flexDirection: 'column-reverse' }}>
                      {bucket.addtocart > 0 && <div style={{ flex: bucket.addtocart, background: 'rgba(21,17,13,0.25)' }} />}
                      {bucket.checkout_start > 0 && <div style={{ flex: bucket.checkout_start, background: 'rgba(21,17,13,0.55)' }} />}
                      {bucket.purchase > 0 && <div style={{ flex: bucket.purchase, background: T.accent }} />}
                    </div>
                  ) : (
                    <div style={{ height: 2, background: T.line }} />
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: T.soft, marginBottom: 24 }}>
            <span>5m ago</span>
            <span>now</span>
          </div>
          <div style={{ display: 'flex', gap: 16, fontSize: 11, color: T.soft, marginBottom: 24 }}>
            <span><span style={{ display: 'inline-block', width: 8, height: 8, background: 'rgba(21,17,13,0.25)', marginRight: 6 }} />Added to cart</span>
            <span><span style={{ display: 'inline-block', width: 8, height: 8, background: 'rgba(21,17,13,0.55)', marginRight: 6 }} />Checkout started</span>
            <span><span style={{ display: 'inline-block', width: 8, height: 8, background: T.accent, borderRadius: 2, marginRight: 6 }} />Purchased</span>
          </div>

          {live.activity.recent.length === 0 ? (
            <p style={{ color: T.soft, fontSize: 14 }}>No activity in the last 5 minutes.</p>
          ) : (
            <div>
              {live.activity.recent.map((ev, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '8px 0', borderTop: i === 0 ? 'none' : `1px solid ${T.line}` }}>
                  <span>
                    {ACTIVITY_LABELS[ev.type] || ev.type}
                    {ev.productName && ` — ${ev.productName}`}
                    {ev.type === 'purchase' && ev.amount != null && ` — $${Number(ev.amount).toFixed(2)}`}
                  </span>
                  <span style={{ color: T.soft }}>{timeAgo(ev.ts)}</span>
                </div>
              ))}
            </div>
          )}
        </Section>

        {/* PAYMENT METHODS */}
        <Section title={`Payment methods ${rangePhrase(dashRange)}`}>
          {!dashboard || dashboard.paymentMethods.length === 0 ? (
            <p style={{ color: T.soft, fontSize: 14 }}>{dashRange === 'today' ? 'No orders yet today.' : `No orders ${rangePhrase(dashRange)}.`}</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {dashboard.paymentMethods.map(({ method, count, revenue }) => {
                const maxCount = Math.max(...dashboard.paymentMethods.map((m) => m.count));
                return (
                  <div key={method} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 13, width: 110, flexShrink: 0 }}>{method}</span>
                    <div style={{ flex: 1, height: 8, background: T.paper, borderRadius: 999 }}>
                      <div style={{ height: '100%', width: `${(count / maxCount) * 100}%`, background: T.accent, borderRadius: 999 }} />
                    </div>
                    <span style={{ fontSize: 13, color: T.soft, width: 90, textAlign: 'right', flexShrink: 0 }}>
                      {count} order{count === 1 ? '' : 's'} · ${revenue.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        {/* FUNNEL / CONVERSION */}
        <Section title={`Recorded activity — ${rangePhrase(dashRange)}`}>
          <p style={{ color: T.soft, fontSize: 13, margin: '0 0 12px' }}>Percentages compare recorded activity counts for this period; they are not matched shopper cohorts.</p>
          {dashboard && (
            <div className="funnel-grid" style={funnelGrid}>
              <FunnelStep label="Visitors" value={dashboard.funnel.pageviews} />
              <FunnelStep label="Recorded add-to-carts" value={dashboard.funnel.addToCart} rate={activityRatio(dashboard.funnel.addToCart, dashboard.funnel.pageviews, "per visitor")} />
              <FunnelStep label="Recorded checkout starts" value={dashboard.funnel.checkoutStarts} rate={activityRatio(dashboard.funnel.checkoutStarts, dashboard.funnel.addToCart, "per recorded add-to-cart")} />
              <FunnelStep label="Purchases" value={dashboard.funnel.purchases} rate={<>{activityRatio(dashboard.funnel.purchases, dashboard.funnel.pageviews, "per visitor")}<br />{activityRatio(dashboard.funnel.purchases, dashboard.funnel.checkoutStarts, "per recorded checkout start")}</>} />
            </div>
          )}
        </Section>

        {/* Estimated cart activity and separately measured friction signals. */}
        <CartFunnelReport refreshKey={refreshKey} />

        </>)}

        {tab === 'reviews' && (<>
        {/* PENDING REVIEWS */}
        <Section title={`Pending approval (${pendingReviews.length})`}>
          {reviewsLoading ? (
            <p style={{ color: T.soft, fontSize: 14 }}>Loading…</p>
          ) : pendingReviews.length === 0 ? (
            <p style={{ color: T.soft, fontSize: 14 }}>Nothing waiting on approval.</p>
          ) : (
            <div style={{ maxHeight: 420, overflowY: 'auto' }}>
              {pendingReviews.map((r) => (
                <div key={`${r.productId}-${r.id}`} style={reviewRow}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, color: T.soft, marginBottom: 4 }}>
                      {r.productName} · {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} · {r.author} · {new Date(r.createdAt).toLocaleDateString()}
                    </div>
                    <div style={{ fontSize: 14 }}>{r.text}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    <button onClick={() => handleApproveReview(r.productId, r.id)} style={S.btnOutline}>Approve</button>
                    <button onClick={() => handleDeleteReview(r.productId, r.id)} style={deleteBtn}>Reject</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

        {/* PUBLISHED REVIEWS */}
        <Section title={`Published reviews (${approvedReviews.length})`}>
          {reviewsLoading ? (
            <p style={{ color: T.soft, fontSize: 14 }}>Loading…</p>
          ) : approvedReviews.length === 0 ? (
            <p style={{ color: T.soft, fontSize: 14 }}>No published reviews yet.</p>
          ) : (
            <div style={{ maxHeight: 420, overflowY: 'auto' }}>
              {approvedReviews.map((r) => (
                <div key={`${r.productId}-${r.id}`} style={reviewRow}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, color: T.soft, marginBottom: 4 }}>
                      {r.productName} · {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} · {r.author} · {new Date(r.createdAt).toLocaleDateString()}
                      {r.source === 'imported' && <span style={{ marginLeft: 8, fontStyle: 'italic' }}>(imported)</span>}
                    </div>
                    <div style={{ fontSize: 14 }}>{r.text}</div>
                  </div>
                  <button onClick={() => handleDeleteReview(r.productId, r.id)} style={deleteBtn}>Delete</button>
                </div>
              ))}
            </div>
          )}
        </Section>

        {/* IMPORT REVIEW */}
        <Section title="Add a review manually">
          <p style={{ fontSize: 12, color: T.soft, marginBottom: 16 }}>Use this to bring over reviews from your other site, one at a time.</p>
          <form onSubmit={handleImportSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 480 }}>
            <select value={importForm.productId} onChange={(e) => setImportForm({ ...importForm, productId: e.target.value })} style={formInput}>
              {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <div style={{ display: 'flex', gap: 12 }}>
              <select value={importForm.rating} onChange={(e) => setImportForm({ ...importForm, rating: Number(e.target.value) })} style={{ ...formInput, width: 100 }}>
                {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n === 1 ? '' : 's'}</option>)}
              </select>
              <input placeholder="Author name" value={importForm.author} onChange={(e) => setImportForm({ ...importForm, author: e.target.value })} style={{ ...formInput, flex: 1 }} />
            </div>
            <textarea placeholder="Review text" value={importForm.text} onChange={(e) => setImportForm({ ...importForm, text: e.target.value })} style={{ ...formInput, minHeight: 80 }} required />
            {importMessage && <p style={{ fontSize: 12, color: T.ink }}>{importMessage}</p>}
            <button type="submit" style={{ ...S.btnFill, alignSelf: 'flex-start' }}>Add review</button>
          </form>
        </Section>

        {/* CSV IMPORT */}
        <Section title="Import reviews from a CSV">
          <p style={{ fontSize: 12, color: T.soft, marginBottom: 16 }}>
            Choose the product these reviews are for, then upload a CSV. Columns (any order, header names are
            flexible): <strong>rating</strong> (1–5), <strong>text</strong>, <strong>author</strong>. Imported
            reviews publish immediately.
          </p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
            <select
              value={csvProductId}
              onChange={(e) => setCsvProductId(e.target.value)}
              disabled={csvStatus === 'processing'}
              style={{ ...formInput, width: 220 }}
            >
              {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} disabled={csvStatus === 'processing' || !csvProductId} />
          </div>
          {csvStatus === 'processing' && <p style={{ fontSize: 13, color: T.soft, marginTop: 12 }}>Importing…</p>}
          {csvSummary && (
            <div style={{ marginTop: 16, fontSize: 13 }}>
              <p style={{ color: T.ink, marginBottom: 8 }}>
                Imported {csvSummary.imported} for {csvSummary.productName}{csvSummary.skipped.length > 0 ? `, skipped ${csvSummary.skipped.length}` : ''}.
              </p>
              {csvSummary.skipped.length > 0 && (
                <div style={{ maxHeight: 200, overflowY: 'auto', color: '#a13d2b' }}>
                  {csvSummary.skipped.map((s, i) => (
                    <div key={i}>Row {s.row}: {s.reason}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Section>

        </>)}

        {tab === 'discounts' && (<>
        {/* DISCOUNT CODES */}
        <Section title={`Discount codes (${discounts.length})`}>
          {discounts.length === 0 ? (
            <p style={{ color: T.soft, fontSize: 14, marginBottom: 20 }}>No discount codes yet.</p>
          ) : (
            <div style={{ marginBottom: 20 }}>
              {discounts.map((d) => (
                <div key={d.code} style={reviewRow}>
                  <div style={{ flex: 1, fontSize: 14 }}>
                    <strong>{d.code}</strong> — {d.type === 'percent' ? `${d.value}% off` : `$${d.value} off`}
                  </div>
                  <button onClick={() => handleRemoveDiscount(d.code)} style={deleteBtn}>Remove</button>
                </div>
              ))}
            </div>
          )}
          <form onSubmit={handleAddDiscount} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <label style={formLabel}>Code</label>
              <input
                placeholder="SUMMER20"
                value={discountForm.code}
                onChange={(e) => setDiscountForm({ ...discountForm, code: e.target.value })}
                style={{ ...formInput, width: 160 }}
                required
              />
            </div>
            <div>
              <label style={formLabel}>Type</label>
              <select value={discountForm.type} onChange={(e) => setDiscountForm({ ...discountForm, type: e.target.value })} style={{ ...formInput, width: 120 }}>
                <option value="percent">% off</option>
                <option value="fixed">$ off</option>
              </select>
            </div>
            <div>
              <label style={formLabel}>Value</label>
              <input
                type="number"
                min="1"
                value={discountForm.value}
                onChange={(e) => setDiscountForm({ ...discountForm, value: e.target.value })}
                style={{ ...formInput, width: 100 }}
                required
              />
            </div>
            <button type="submit" style={S.btnFill}>Add code</button>
          </form>
          {discountFormMessage && <p style={{ fontSize: 12, color: T.ink, marginTop: 12 }}>{discountFormMessage}</p>}
        </Section>
        </>)}
        </main>
      </div>

      <style jsx>{`
        .visitor-head-row, .visitor-row { display: flex; }
        .visitor-col-stage { flex: 0 0 110px; }
        .visitor-col-source { flex: 0 0 150px; }
        .visitor-col-page { flex: 1; }
        .visitor-col-field { flex: 0 0 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .visitor-col-scroll { flex: 0 0 130px; }
        .visitor-col-location { flex: 0 0 120px; }
        .visitor-col-when { flex: 0 0 90px; text-align: right; }
        @media (max-width: 900px) {
          .visitor-head-row { display: none; }
          .visitor-row { flex-wrap: wrap; row-gap: 6px; }
          .visitor-col-stage { flex: 1 1 50%; order: 1; }
          .visitor-col-location { flex: 1 1 50%; order: 2; text-align: right; }
          .visitor-col-source { flex: 1 1 100%; order: 3; }
          .visitor-col-page { flex: 1 1 60%; order: 4; }
          .visitor-col-field { flex: 1 1 100%; order: 5; text-align: right; white-space: normal; }
          .visitor-col-scroll { flex: 1 1 40%; order: 6; justify-content: flex-end; }
          .visitor-col-when { flex: 1 1 40%; order: 6; }
        }
        .live-dot {
          width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
          background: #22c55e;
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.5);
          animation: live-pulse 2s infinite;
        }
        .live-dot-idle {
          background: ${T.line};
          box-shadow: none;
          animation: none;
        }
        @keyframes live-pulse {
          0% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.5); }
          70% { box-shadow: 0 0 0 8px rgba(34, 197, 94, 0); }
          100% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0); }
        }
        .stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
        .funnel-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }
        @media (max-width: 640px) {
          .stat-grid { grid-template-columns: 1fr; }
          .funnel-grid { grid-template-columns: repeat(2, 1fr); }
        }
      `}</style>
    </div>
  );
}

function StatCard({ label, value, highlight }) {
  return (
    <div style={{ ...statCard, ...(highlight ? { boxShadow: `inset 0 0 0 2px ${T.accent}, ${T.shadow}` } : {}) }}>
      <div style={{ fontSize: 13, fontWeight: 500, color: T.soft, marginBottom: 6 }}>{label}</div>
      <div style={{ fontWeight: 600, fontSize: 32, letterSpacing: '-0.02em', lineHeight: 1.1 }}>{value}</div>
    </div>
  );
}

function activityRatio(numerator, denominator, label) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return `— ${label}`;
  return `${((numerator / denominator) * 100).toFixed(1)}% ${label}`;
}

function FunnelStep({ label, value, rate }) {
  return (
    <div>
      <div style={{ fontSize: 13, fontWeight: 500, color: T.soft }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em' }}>{value ?? 0}</div>
      {rate && <div style={{ fontSize: 12, color: T.accent, fontWeight: 500, marginTop: 2 }}>{rate}</div>}
    </div>
  );
}

const ADMIN_TABS = [
  ['dashboard', 'Dashboard'],
  ['hourly-conversion', 'Conversion by Hour'],
  ['orders', 'Orders'],
  ['visitors', 'Visitors'],
  ['live-chat', 'Live Chat'],
  ['subscribers', 'Subscribers'],
  ['reviews', 'Reviews'],
  ['discounts', 'Discounts'],
  ['inbox', 'Inbox'],
  ['paths', 'Paths'],
  ['settings', 'Settings'],
];

// Subscribers tab: everyone who has given an email or phone — newsletter
// signups, checkouts (paid or abandoned), and customers — with whether they
// bought, what was in an abandoned cart, and whether they opted in to email.
const SUB_FILTERS = [['all', 'All'], ['abandoned', 'Abandoned checkout'], ['customers', 'Customers'], ['newsletter', 'Signups'], ['optedin', 'Emails OK'], ['optedout', 'Not opted in'], ['automated', 'Sent an automation'], ['noautomation', 'No automation yet']];

// Automation emails this person was sent, newest first (subscriber
// automationsSent, from lib/subscribersStore.js's markAbandonedEmailSent).
// Records from before that list existed only kept the last send time.
function automationsSent(s) {
  const list = s.automationsSent?.length ? s.automationsSent
    : s.abandonedEmailSentAt ? [{ flow: 'Abandoned checkout', subject: null, sentAt: s.abandonedEmailSentAt }] : [];
  return [...list].sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
}

function subscriberStatus(s) {
  if (s.orders?.count) return { kind: 'customer', label: `Customer · ${s.orders.count} order${s.orders.count === 1 ? '' : 's'} · $${s.orders.spent.toFixed(2)}`, color: T.ink };
  if (s.sources?.includes('order')) return { kind: 'customer', label: 'Customer', color: T.ink };
  if (s.lastCheckoutAt) return { kind: 'abandoned', label: 'Abandoned checkout', color: '#a13d2b' };
  return { kind: 'newsletter', label: s.sources?.includes('cart') && !s.sources?.includes('newsletter') ? 'Signed up in cart for 15% off' : 'Newsletter signup', color: T.soft };
}

function SubscribersTab({ refreshKey }) {
  const [list, setList] = React.useState(null);
  const [error, setError] = React.useState('');
  const [filter, setFilter] = React.useState('all');
  const [query, setQuery] = React.useState('');

  const load = React.useCallback(() => {
    setError('');
    fetch('/api/admin/subscribers')
      .then((r) => r.json().then((d) => (r.ok ? d : Promise.reject(new Error(d.error || 'Could not load subscribers.')))))
      .then((d) => setList(d.subscribers || []))
      .catch((err) => setError(err.message));
  }, []);
  React.useEffect(() => { load(); }, [load, refreshKey]);

  const matches = (s, f) => {
    const st = subscriberStatus(s).kind;
    if (f === 'abandoned') return st === 'abandoned';
    if (f === 'customers') return st === 'customer';
    if (f === 'newsletter') return s.sources?.includes('newsletter') || s.sources?.includes('cart');
    if (f === 'optedin') return s.consent && s.email;
    if (f === 'optedout') return !s.consent;
    if (f === 'automated') return automationsSent(s).length > 0;
    if (f === 'noautomation') return Boolean(s.email) && !automationsSent(s).length;
    return true;
  };
  const counts = React.useMemo(() => Object.fromEntries(SUB_FILTERS.map(([k]) => [k, (list || []).filter((s) => matches(s, k)).length])), [list]);
  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list || []).filter((s) => matches(s, filter) && (!q || [s.email, s.phone, s.name, s.city, s.state, ...(s.cart || []).map((i) => i.name)].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [list, filter, query]);

  const toggleConsent = async (s) => {
    const res = await fetch('/api/admin/subscribers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: s.key, consent: !s.consent }) });
    const d = await res.json();
    if (d.subscriber) setList((prev) => prev.map((x) => (x.key === s.key ? { ...x, ...d.subscriber } : x)));
  };

  // Sends the abandoned-checkout email with a sample cart, to check Resend is
  // set up (pages/api/admin/abandoned-email-test.js).
  const sendTestReminder = async () => {
    const to = window.prompt('Send a test abandoned-checkout email to:');
    if (!to) return;
    const res = await fetch('/api/admin/abandoned-email-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) });
    const d = await res.json().catch(() => ({}));
    window.alert(res.ok ? `Test email sent to ${to}.` : `Couldn't send: ${d.error || res.status}`);
  };

  const exportCsv = () => {
    const header = ['Email', 'Phone', 'Name', 'City', 'State', 'Status', 'Emails OK', 'Sources', 'Abandoned cart', 'Automations sent', 'First seen', 'Last seen'];
    const lines = rows.map((s) => [s.email, s.phone, s.name, s.city, s.state, subscriberStatus(s).label, s.consent ? 'yes' : 'no', (s.sources || []).join(' '),
      subscriberStatus(s).kind === 'abandoned' ? (s.cart || []).map((i) => `${i.name} x${i.quantity}`).join('; ') : '',
      automationsSent(s).map((a) => `${a.flow} (${new Date(a.sentAt).toLocaleString()})`).join('; '),
      s.firstSeen ? new Date(s.firstSeen).toLocaleString() : '', s.lastSeen ? new Date(s.lastSeen).toLocaleString() : ''].map(csvCell).join(','));
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `smells-iconic-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Section
      title={list ? `${rows.length} ${rows.length === 1 ? 'person' : 'people'}` : 'Subscribers'}
      action={<div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={sendTestReminder} style={S.btnOutline}>Send test reminder</button>
        <button type="button" onClick={exportCsv} disabled={!rows.length} style={S.btnOutline}>Export CSV</button>
        <button type="button" onClick={load} style={S.btnOutline}>Refresh</button>
      </div>}
    >
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {SUB_FILTERS.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setFilter(key)} style={{ ...chip, cursor: 'pointer', background: filter === key ? T.ink : 'rgba(0,0,0,0.05)', color: filter === key ? T.white : T.ink }}>{label} · {counts[key] ?? 0}</button>
        ))}
      </div>
      <input placeholder="Search email, phone, name, city, product…" value={query} onChange={(e) => setQuery(e.target.value)}
        style={{ width: '100%', boxSizing: 'border-box', height: 40, padding: '0 12px', border: '1px solid rgba(0,0,0,0.12)', background: T.white, fontSize: 14, marginBottom: 16 }} />

      {list === null && !error && <p style={{ color: T.soft, fontSize: 14 }}>Loading…</p>}
      {error && <p style={{ color: '#a13d2b', fontSize: 14 }}>{error}</p>}
      {list && rows.length === 0 && <p style={{ color: T.soft, fontSize: 14 }}>No one here yet. People appear as soon as they sign up or type their email/phone at checkout.</p>}

      {rows.map((s) => {
        const st = subscriberStatus(s);
        return (
          <div key={s.key} style={{ padding: '14px 0', borderTop: `1px solid ${T.line}`, fontSize: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <span>
                <span style={{ fontWeight: 600 }}>{s.name || s.email || s.phone}</span>
                {s.name && s.email && <span style={{ color: T.soft }}> · {s.email}</span>}
                {s.phone && <span style={{ color: T.soft }}> · {s.phone}</span>}
              </span>
              <span style={{ color: T.soft, fontSize: 13 }}>
                {[s.city, s.state].filter(Boolean).join(', ')}{(s.city || s.state) ? ' · ' : ''}last seen {s.lastSeen ? new Date(s.lastSeen).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
              <span style={{ fontWeight: 600, color: st.color }}>{st.label}</span>
              {st.kind === 'abandoned' && s.cart?.length > 0 && (
                <span style={{ color: T.soft }}>left {s.cart.map((i) => `${i.name} ×${i.quantity}`).join(', ')} (${s.cart.reduce((t, i) => t + i.price * i.quantity, 0).toFixed(2)})</span>
              )}
              <span style={{ color: T.soft, fontSize: 13 }}>via {(s.sources || []).join(', ')}</span>
              <button type="button" onClick={() => toggleConsent(s)} title="Whether they agreed to marketing emails"
                style={{ ...chip, cursor: 'pointer', background: s.consent ? T.blush : T.white, color: s.consent ? T.ink : T.soft }}>
                {s.consent ? 'Emails OK' : 'Not opted in'}
              </button>
            </div>
            {s.email && (
              <div style={{ marginTop: 6, fontSize: 13, color: T.soft }}>
                {automationsSent(s).length ? (
                  <>
                    <span>Automations sent:</span>
                    {automationsSent(s).map((a) => (
                      <div key={a.sentAt} style={{ paddingLeft: 12 }}>
                        <span style={{ color: T.ink }}>{a.flow}</span>
                        {a.subject && <> · &ldquo;{a.subject}&rdquo;</>} · {new Date(a.sentAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </div>
                    ))}
                  </>
                ) : 'No automation emails sent yet'}
              </div>
            )}
          </div>
        );
      })}
    </Section>
  );
}

// Orders tab: every order kept (45 days) with customer, shipping, items,
// payment, where they came from, tracking, and actions
// (refund through the company that took the payment, cancel, archive).
const ORDER_RANGES = [['today', 'Today', 1], ['yesterday', 'Yesterday', 1], ['7d', 'Last 7 days', 7], ['30d', 'Last 30 days', 30], ['all', 'All (45 days)', 45]];
// Calendar day (YYYY-MM-DD) in the store's Pacific timezone — the same days
// the order ledger and dashboard use — so "Today"/"Yesterday" match them.
const orderDateTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const storeDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
const storeDayOf = (t) => storeDay.format(new Date(t));
const ORDER_STATUSES = [['open', 'Open'], ['unshipped', 'To ship'], ['shipped', 'Fulfilled'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled'], ['archived', 'Archived'], ['every', 'Everything']];

function orderState(o) {
  if (o.status === 'refunded') return { label: 'Refunded', color: '#a13d2b' };
  if (o.status === 'cancelled') return { label: 'Cancelled', color: T.soft };
  if (o.status === 'archived') return { label: 'Archived', color: T.soft };
  // A tracking number on the order means it has been fulfilled.
  if (o.trackingNumber) return { label: 'Fulfilled', color: T.soft, icon: '✓ ' };
  return { label: 'To ship', color: T.ink };
}

function customerName(o) {
  const s = o.shipping || {};
  return (s.name || `${s.firstName || ''} ${s.lastName || ''}`).trim();
}

function csvCell(v) {
  const t = v == null ? '' : String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function OrdersTab({ refreshKey }) {
  const [orders, setOrders] = React.useState(null);
  const [error, setError] = React.useState('');
  const [range, setRange] = React.useState('30d');
  const [statusFilter, setStatusFilter] = React.useState('open');
  const [query, setQuery] = React.useState('');
  const [openId, setOpenId] = React.useState(null);
  const [busy, setBusy] = React.useState({});
  const [msg, setMsg] = React.useState({});
  const [tracking, setTracking] = React.useState({});
  const [stripeSyncBusy,setStripeSyncBusy] = React.useState(false);
  const [stripeSyncMessage,setStripeSyncMessage] = React.useState('');
  const syncExistingStripeTracking = async () => {
    setStripeSyncBusy(true);setStripeSyncMessage('');
    try {const r=await fetch('/api/admin/orders/stripe-tracking',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.error || 'Could not sync tracking.');setStripeSyncMessage(`Stripe tracking: ${d.synced} synced / ${d.fulfilledStripeOrders} fulfilled orders; ${d.pending} queued for retry.`);load();}
    catch(e){setStripeSyncMessage(e.message);}finally{setStripeSyncBusy(false);}
  };
  // Address typed into an order's "Send confirmation" box, per order id —
  // starts as the order's own email.
  const [confirmTo, setConfirmTo] = React.useState({});

  const load = React.useCallback(() => {
    setError('');
    fetch('/api/admin/orders')
      .then((r) => r.json().then((d) => (r.ok ? d : Promise.reject(new Error(d.error || 'Could not load orders.')))))
      .then((d) => setOrders(d.orders || []))
      .catch((err) => setError(err.message));
  }, []);
  React.useEffect(() => { load(); }, [load, refreshKey]);

  const replace = (order) => setOrders((prev) => prev.map((o) => (o.id === order.id ? order : o)));

  // Orders ticked in the list, for "Export selected".
  const [selected, setSelected] = React.useState([]);
  const [selectedMessage, setSelectedMessage] = React.useState('');
  const toggleSelected = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const act = async (o, key, url, body, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy((b) => ({ ...b, [o.id]: key }));
    setMsg((m) => ({ ...m, [o.id]: '' }));
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: o.id, ...body }) });
      const data = await res.json();
      if (data.order) replace(data.order);
      if (!res.ok) throw new Error(data.error || 'Something went wrong.');
      if (key === 'trackEmail') {
        if (!data.order || data.order.trackingNumber !== body.trackingNumber.trim()) {
          throw new Error('Tracking was not confirmed. No tracking email was sent.');
        }
        const sent = await fetch('/api/admin/orders/tracking-email', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: data.order.id, orderDay: storeDayOf(data.order.createdAt), trackingNumber: data.order.trackingNumber }),
        });
        const outcome = await sent.json();
        if (outcome.order) replace(outcome.order);
        if (!sent.ok) throw new Error(`Tracking saved. ${outcome.error || 'Email could not be confirmed.'}`);
        setMsg((m) => ({ ...m, [o.id]: { ok: true, text: outcome.alreadySent ? 'Tracking email was already sent.' : 'Tracking saved and email sent.' } }));
        return;
      }
      if (key === 'trackingNotice') {
        setMsg((m) => ({ ...m, [o.id]: { ok: true, text: data.alreadySent ? 'Tracking email was already sent.' : 'Tracking email sent.' } }));
        return;
      }
      setMsg((m) => ({ ...m, [o.id]: { ok: true, text: key === 'refund' ? 'Refunded.' : key === 'track' ? data.order?.processor === 'stripe' ? data.order?.stripeTrackingSync?.status === 'synced' ? 'Tracking saved and synced to Stripe.' : 'Tracking saved. Stripe sync pending; automatic retry is scheduled.' : 'Tracking saved.' : key === 'confirm' ? `Confirmation sent to ${body.to}.` : 'Updated.' } }));
    } catch (err) {
      setMsg((m) => ({ ...m, [o.id]: { ok: false, text: err.message } }));
    } finally {
      setBusy((b) => ({ ...b, [o.id]: null }));
    }
  };

  const rows = React.useMemo(() => {
    const days = ORDER_RANGES.find(([k]) => k === range)?.[2] || 45;
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const onlyDay = range === 'today' ? storeDayOf(Date.now()) : range === 'yesterday' ? storeDayOf(Date.now() - 24 * 60 * 60 * 1000) : null;
    const q = query.trim().toLowerCase();
    return (orders || []).filter((o) => {
      if (onlyDay ? storeDayOf(o.createdAt) !== onlyDay : new Date(o.createdAt).getTime() < since) return false;
      const st = o.status || 'paid';
      if (statusFilter === 'open' && !['paid', undefined].includes(o.status) ) return false;
      if (statusFilter === 'unshipped' && (st !== 'paid' || o.trackingNumber)) return false;
      if (statusFilter === 'shipped' && (st !== 'paid' || !o.trackingNumber)) return false;
      if (['refunded', 'cancelled', 'archived'].includes(statusFilter) && st !== statusFilter) return false;
      if (!q) return true;
      const hay = [o.id, o.orderNumber, o.orderNumber && `#${o.orderNumber}`, o.email, customerName(o), o.paymentMethod, o.trackingNumber, o.shipping?.city, o.shipping?.zip,
        ...(o.items || []).map((i) => i.name), attributionSource(o).source, attributionSource(o).campaign].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [orders, range, statusFilter, query]);

  const totals = React.useMemo(() => {
    const paid = rows.filter((o) => !['refunded', 'cancelled'].includes(o.status));
    return { count: rows.length, revenue: paid.reduce((s, o) => s + Number(o.amount || 0), 0) };
  }, [rows]);

  const downloadCsv = (header, lines, name) => {
    const blob = new Blob([[header.map(csvCell).join(','), ...lines.map((l) => l.map(csvCell).join(','))].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `smells-iconic-${name}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const exportCsv = () => {
    const header = ['Date', 'Order #', 'Order ID', 'Status', 'Customer', 'Email', 'Phone', 'Address', 'Apt', 'City', 'State', 'ZIP', 'Items', 'Amount', 'Payment', 'Source', 'Campaign', 'Carrier', 'Tracking'];
    const lines = rows.map((o) => {
      const s = o.shipping || {};
      const { source, campaign } = attributionSource(o);
      return [orderDateTime.format(new Date(o.createdAt)), o.orderNumber || '', o.id, orderState(o).label, customerName(o), o.email, s.phone, s.address, s.apt, s.city, s.state, s.zip,
        (o.items || []).map((i) => `${i.name} x${i.quantity}`).join('; '), Number(o.amount || 0).toFixed(2), o.paymentMethod, source, campaign, o.carrier, o.trackingNumber];
    });
    downloadCsv(header, lines, 'orders');
  };

  // Just the ticked orders: who, where to ship, and what's in the order.
  const exportSelected = () => {
    const header = ['Order #', 'Order ID', 'Date', 'Name', 'Email', 'Phone', 'Address', 'Apt', 'City', 'State', 'ZIP', 'Items', 'Total qty'];
    const lines = (orders || []).filter((o) => selected.includes(o.id)).map((o) => {
      const s = o.shipping || {};
      const items = o.items || [];
      return [o.orderNumber || '', o.id, orderDateTime.format(new Date(o.createdAt)), customerName(o), o.email, s.phone, s.address, s.apt, s.city, s.state, s.zip,
        items.map((i) => `${i.name} x${i.quantity || 1}`).join('; '), items.reduce((n, i) => n + Number(i.quantity || 1), 0)];
    });
    downloadCsv(header, lines, `selected-orders-${lines.length}`);
  };

  const field = { height: 40, padding: '0 12px', border: '1px solid rgba(0,0,0,0.12)', background: T.white, fontSize: 14 };

  return (
    <Section
      title={orders ? `${totals.count} order${totals.count === 1 ? '' : 's'} · $${totals.revenue.toFixed(2)}` : 'Orders'}
      action={<div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={syncExistingStripeTracking} disabled={stripeSyncBusy} style={S.btnOutline}>{stripeSyncBusy ? 'Syncing Stripe…' : 'Sync Stripe tracking'}</button>
        <button type="button" onClick={exportCsv} disabled={!rows.length} style={S.btnOutline}>Export CSV</button>
        <button type="button" onClick={load} style={S.btnOutline}>Refresh</button>
      </div>}
    >
      {stripeSyncMessage && <p role="status" style={{fontSize:13,marginBottom:12}}>{stripeSyncMessage}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {ORDER_STATUSES.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setStatusFilter(key)} style={{ ...chip, cursor: 'pointer', background: statusFilter === key ? T.ink : 'rgba(0,0,0,0.05)', color: statusFilter === key ? T.white : T.ink }}>{label}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <input placeholder="Search name, email, order #, product, tracking…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...field, flex: 1, minWidth: 220 }} />
        <select value={range} onChange={(e) => setRange(e.target.value)} style={field}>
          {ORDER_RANGES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>

      {(() => {
        const shown = rows.map((o) => o.id);
        const all = shown.length > 0 && shown.every((id) => selected.includes(id));
        if (!shown.length && !selected.length && !selectedMessage) return null;
        return (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 12px', fontSize: 13 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: shown.length ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={all} disabled={!shown.length} onChange={() => setSelected(all ? selected.filter((id) => !shown.includes(id)) : [...new Set([...selected, ...shown])])} />
              Select all shown ({shown.length})
            </label>
            {selected.length > 0 && (
              <>
                <button type="button" onClick={exportSelected} style={{ ...S.btnFill, height: 36, padding: '0 16px', fontSize: 13 }}>
                  Export {selected.length} selected to CSV
                </button>
                <button type="button" onClick={() => setSelected([])} style={{ ...S.btnOutline, height: 36, padding: '0 14px', fontSize: 12 }}>Clear</button>
              </>
            )}
            {selectedMessage && <span>{selectedMessage}</span>}
          </div>
        );
      })()}
      {orders === null && !error && <p style={{ color: T.soft, fontSize: 14 }}>Loading…</p>}
      {error && <p style={{ color: '#a13d2b', fontSize: 14 }}>{error}</p>}
      {orders && rows.length === 0 && <p style={{ color: T.soft, fontSize: 14 }}>No orders match.</p>}

      {rows.map((o) => {
        const state = orderState(o);
        const open = openId === o.id;
        const s = o.shipping || {};
        const { source, campaign } = attributionSource(o);
        const attr = o.attribution || {};
        const t = tracking[o.id] ?? { carrier: o.carrier || 'USPS', trackingNumber: o.trackingNumber || '', trackingUrl: o.trackingUrl || '' };
        const setT = (k, v) => setTracking((prev) => ({ ...prev, [o.id]: { ...t, [k]: v } }));
        const m = msg[o.id];
        const trackingDirty = t.trackingNumber.trim() !== (o.trackingNumber || '') || t.carrier !== (o.carrier || 'USPS') || t.trackingUrl.trim() !== (o.trackingUrl || '');
        const noticeSent = orderEmailLog(o).some((e) => e.type === 'order_shipped' && e.ok && (!e.trackingNumber || e.trackingNumber === t.trackingNumber.trim()));
        const canEmailTracking = (o.status || 'paid') === 'paid' && !o.refundedAt && !!o.email && /^[a-z0-9][a-z0-9 -]{0,79}$/i.test(t.trackingNumber.trim());
        return (
          <div key={o.id} style={{ borderTop: `1px solid ${T.line}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: '0 0 18px' }}>
              <input type="checkbox" aria-label="Select order" checked={selected.includes(o.id)} onChange={() => toggleSelected(o.id)} />
            </span>
            <button type="button" onClick={() => setOpenId(open ? null : o.id)} style={{ display: 'flex', flex: 1, minWidth: 0, gap: 12, alignItems: 'center', padding: '14px 0', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', flexWrap: 'wrap', fontSize: 14, color: T.ink }}>
              <span style={{ flex: '0 0 56px', fontWeight: 600 }}>{orderNo(o)}</span>
              <span style={{ flex: '0 0 120px', color: T.soft }} title={new Date(o.createdAt).toUTCString()}>{orderDateTime.format(new Date(o.createdAt))}</span>
              <span style={{ flex: '1 1 180px', minWidth: 0 }}>
                <span style={{ fontWeight: 600 }}>{customerName(o) || o.email || 'Customer'}</span>
                <span style={{ color: T.soft }}> · {(o.items || []).map((i) => `${i.name} ×${i.quantity}`).join(', ')}</span>
              </span>
              <span style={{ flex: '0 0 80px', fontWeight: 600 }}>${Number(o.amount || 0).toFixed(2)}</span>
              <span style={{ flex: '0 0 90px', fontWeight: 600, color: state.color }}>{state.icon}{state.label}</span>
              <span style={{ flex: '0 0 130px', fontSize: 12, color: o.trackingNumber ? T.ink : T.soft, wordBreak: 'break-all' }} title={o.trackingNumber ? 'Tracking number' : undefined}>
                {o.trackingNumber ? `${o.carrier ? `${o.carrier} ` : ''}${o.trackingNumber}` : (o.status || 'paid') === 'paid' && !o.trackingNumber ? (o.shipping?.address ? 'Not shipped' : 'No address') : ''}
              </span>
              <span style={{ flex: '0 0 16px', color: T.soft }}>{open ? '−' : '+'}</span>
            </button>
            </div>

            {open && (
              <div style={{ padding: '4px 0 20px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 18, fontSize: 14 }}>
                <div>
                  <div style={orderLabel}>Customer</div>
                  <div>{customerName(o) || '—'}</div>
                  {o.email && <div><a href={`mailto:${o.email}`} style={{ color: T.ink }}>{o.email}</a></div>}
                  {s.phone && <div>{s.phone}</div>}
                </div>
                <div>
                  <div style={orderLabel}>Ship to</div>
                  {s.address ? (
                    <div>{s.address}{s.apt ? `, ${s.apt}` : ''}<br />{s.city}, {s.state} {s.zip}</div>
                  ) : <div style={{ color: T.soft }}>No address saved</div>}
                </div>
                <div>
                  <div style={orderLabel}>Items</div>
                  {(o.items || []).map((i) => (
                    <div key={i.id}>{i.name} × {i.quantity} — ${(Number(i.price || 0) * i.quantity).toFixed(2)}</div>
                  ))}
                  <div style={{ fontWeight: 600, marginTop: 4 }}>Total ${Number(o.amount || 0).toFixed(2)}</div>
                </div>
                <div>
                  <div style={orderLabel}>Payment</div>
                  <div>{o.paymentMethod || 'Unknown'}{o.processor ? ` (${o.processor})` : ''}</div>
                  <div style={{ fontWeight: 600 }}>Order {orderNo(o)}</div>
                  <div style={{ color: T.soft, fontSize: 12, wordBreak: 'break-all' }} title="The payment company's id for this order">{o.processor || 'Payment'} ID {o.id}</div>
                  {o.refundedAt && <div style={{ color: '#a13d2b' }}>Refunded {new Date(o.refundedAt).toLocaleDateString()}</div>}
                </div>
                <div>
                  <div style={orderLabel}>Came from</div>
                  <div>{source}{campaign ? ` · ${campaign}` : ''}</div>
                  {(attr.utm_content || attr.adset_name) && <div style={{ color: T.soft }}>Ad set: {attr.adset_name || attr.utm_content}</div>}
                  {(attr.utm_term || attr.ad_name) && <div style={{ color: T.soft }}>Ad: {attr.ad_name || attr.utm_term}</div>}
                  {attr.landingPage && <div style={{ color: T.soft }}>Landed on {attr.landingPage}</div>}
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <div style={orderLabel}>Tracking</div>
                  {o.trackingNumber && (
                    <div style={{ marginBottom: 8 }}>
                      {o.carrier ? `${o.carrier} · ` : ''}{o.trackingUrl ? <a href={o.trackingUrl} target="_blank" rel="noreferrer" style={{ color: T.ink }}>{o.trackingNumber}</a> : o.trackingNumber}
                      {o.shippedAt && <span style={{ color: T.soft }}> · shipped {new Date(o.shippedAt).toLocaleDateString()}</span>}
                    </div>
                  )}
                  {o.processor === 'stripe' && (o.trackingNumber || o.stripeTrackingSync) && <p style={{fontSize:12,margin:'8px 0',color:T.soft}}>{o.stripeTrackingSync?.status === 'synced' ? 'Tracking synced to Stripe' : o.stripeTrackingSync?.status === 'pending' ? 'Stripe tracking sync pending — automatic retry is scheduled.' : 'Tracking not yet synced to Stripe — save tracking to sync.'}</p>}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <select value={t.carrier} onChange={(e) => setT('carrier', e.target.value)} style={field}>
                      {['USPS', 'UPS', 'FedEx', 'DHL', 'Other'].map((c) => <option key={c}>{c}</option>)}
                    </select>
                    <input placeholder="Tracking number" value={t.trackingNumber} onChange={(e) => setT('trackingNumber', e.target.value)} style={{ ...field, flex: '1 1 180px' }} />
                    <input placeholder="Tracking link (optional)" value={t.trackingUrl} onChange={(e) => setT('trackingUrl', e.target.value)} style={{ ...field, flex: '1 1 220px' }} />
                    {canEmailTracking && !noticeSent && (
                      <button type="button" disabled={Boolean(busy[o.id])} style={S.btnFill}
                        onClick={() => trackingDirty
                          ? act(o, 'trackEmail', '/api/admin/orders/tracking', t)
                          : act(o, 'trackingNotice', '/api/admin/orders/tracking-email', { orderDay: storeDayOf(o.createdAt), trackingNumber: o.trackingNumber })}>
                        {['trackEmail', 'trackingNotice'].includes(busy[o.id]) ? 'Sending…' : trackingDirty ? 'Save & email tracking' : 'Send tracking email'}
                      </button>
                    )}
                    <button type="button" disabled={Boolean(busy[o.id])} onClick={() => act(o, 'track', '/api/admin/orders/tracking', t)} style={canEmailTracking && !noticeSent ? S.btnOutline : S.btnFill}>
                      {busy[o.id] === 'track' ? 'Saving…' : o.trackingNumber ? 'Update tracking' : canEmailTracking ? 'Save without email' : 'Mark shipped'}
                    </button>
                    {noticeSent && <span style={{ color: T.soft, alignSelf: 'center' }}>Tracking email sent</span>}
                  </div>
                </div>

                {/* Every email sent about this order (lib/emailLog.js),
                    and sending the confirmation to them — or anyone. */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <div style={orderLabel}>Emails sent</div>
                  {orderEmailLog(o).length === 0 ? (
                    <div style={{ color: T.soft, marginBottom: 8 }}>None yet.</div>
                  ) : orderEmailLog(o).map((e, idx) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderBottom: `1px solid ${T.line}` }}>
                      <span style={{ minWidth: 0, wordBreak: 'break-word' }}>
                        {EMAIL_TYPE_LABELS[e.type] || e.type} → {e.to || 'no address'}
                        {!e.ok && e.error && <span style={{ display: 'block', fontSize: 12, color: '#a13d2b' }}>{e.error}</span>}
                      </span>
                      <span style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <span style={{ fontWeight: 600, color: e.ok ? T.ink : '#a13d2b' }}>{e.ok ? 'Sent' : 'Failed'}</span>
                        {e.at && <span style={{ display: 'block', fontSize: 11, color: T.soft }}>{new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>}
                      </span>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                    <input type="email" placeholder="Email address" aria-label="Send confirmation to" value={confirmTo[o.id] ?? o.email ?? ''}
                      onChange={(e) => setConfirmTo((prev) => ({ ...prev, [o.id]: e.target.value }))} style={{ ...field, flex: '1 1 220px', maxWidth: 320 }} />
                    <button type="button" disabled={Boolean(busy[o.id]) || !(confirmTo[o.id] ?? o.email ?? '').trim()} style={S.btnOutline}
                      onClick={() => act(o, 'confirm', '/api/admin/orders/confirmation', { to: (confirmTo[o.id] ?? o.email ?? '').trim() })}>
                      {busy[o.id] === 'confirm' ? 'Sending…' : orderEmailLog(o).some((e) => e.type === 'order_confirmation') ? 'Resend confirmation' : 'Send confirmation'}
                    </button>
                  </div>
                </div>

                <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {o.status !== 'refunded' && (
                    <button type="button" disabled={Boolean(busy[o.id])} style={{ ...S.btnOutline, color: '#a13d2b', borderColor: '#a13d2b' }}
                      onClick={() => act(o, 'refund', '/api/admin/orders/refund', {}, `Refund $${Number(o.amount || 0).toFixed(2)} to ${customerName(o) || o.email || 'this customer'}? This can't be undone.`)}>
                      {busy[o.id] === 'refund' ? 'Refunding…' : `Refund $${Number(o.amount || 0).toFixed(2)}`}
                    </button>
                  )}
                  {(!o.status || o.status === 'paid') && (
                    <button type="button" disabled={Boolean(busy[o.id])} style={S.btnOutline} onClick={() => act(o, 'status', '/api/admin/orders/status', { status: 'cancelled' }, 'Mark this order cancelled? (No money is refunded — use Refund for that.)')}>Cancel</button>
                  )}
                  {o.status !== 'archived' ? (
                    <button type="button" disabled={Boolean(busy[o.id])} style={S.btnOutline} onClick={() => act(o, 'status', '/api/admin/orders/status', { status: 'archived' })}>Archive</button>
                  ) : (
                    <button type="button" disabled={Boolean(busy[o.id])} style={S.btnOutline} onClick={() => act(o, 'status', '/api/admin/orders/status', { status: 'paid' })}>Restore</button>
                  )}
                  {m && <span style={{ fontSize: 13, color: m.ok ? T.ink : '#a13d2b' }}>{m.text}</span>}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </Section>
  );
}

const orderLabel = { fontSize: 12, color: T.soft, marginBottom: 4, fontWeight: 600 };

// Which checkout step a form field belongs to, by its label.
function checkoutStepFor(label) {
  const l = String(label || '').toLowerCase();
  if (!l) return null;
  if (l.includes('email')) return 'Contact';
  if (/card|expir|security|cvc|cvv/.test(l)) return 'Payment';
  if (l.includes('discount')) return 'Discount code';
  if (/name|address|apartment|city|state|zip|phone|country/.test(l)) return 'Delivery';
  return null;
}

// One-line outcome for a visitor: bought, where they left checkout, added
// to cart only, or just browsed — with "still here" for recent activity.
function visitorStatus(j) {
  if (!j) return { kind: 'browse', text: 'Browsed only' };
  if (j.purchased) return { kind: 'purchase', text: `Purchased${j.purchased.amount ? ` · $${Number(j.purchased.amount).toFixed(2)}` : ''}` };
  const active = j.lastSeen && Date.now() - j.lastSeen < 2 * 60 * 1000;
  if (j.checkoutAt) {
    const field = j.lastField && (j.lastField.path === '/checkout' || checkoutStepFor(j.lastField.label)) ? j.lastField.label : null;
    const step = checkoutStepFor(field);
    if (active) return { kind: 'checkout', text: `At checkout now${field ? ` · typing in “${field}”` : ''}` };
    return {
      kind: 'checkout',
      text: field
        ? `Abandoned checkout at ${step || 'checkout'} — last typed in “${field}”`
        : 'Abandoned checkout before typing anything',
    };
  }
  if (j.cart?.length) return { kind: 'cart', text: `${active ? 'Has items in cart' : 'Abandoned cart'} — added ${j.cart.join(', ')}` };
  return { kind: 'browse', text: active ? 'Browsing now' : 'Browsed only' };
}

const STATUS_COLORS = { purchase: T.ink, checkout: T.ink, cart: T.soft, browse: T.soft };
const STATUS_FILTERS = [['all', 'All'], ['cart', 'Added to cart'], ['checkout', 'Reached checkout'], ['purchase', 'Purchased']];

// Visitors tab: who came to the site, from where, and with which URL
// parameters (utm_*, fbclid, gclid, ad names…) on their first page.
// "New" or "3rd visit": how many days this device has visited, this one
// included (lib/analyticsStore.js countVisit). Nothing for visits logged
// before counting began.
function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

function VisitTag({ n }) {
  if (!n) return null;
  const returning = n > 1;
  return (
    <span style={{
      marginLeft: 8, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, verticalAlign: 'middle',
      background: returning ? '#E3F1E4' : '#F1EEEA', color: returning ? '#1F6B2E' : '#6B625A',
    }}
    >
      {returning ? `${ordinal(n)} visit` : 'New'}
    </span>
  );
}

// Who the visitor is (once they've typed an email at checkout or in the
// cart) and a button that sends them the abandoned-checkout email now
// (pages/api/admin/abandoned-email-send.js).
function VisitorEmailAction({ contact, status }) {
  const [state, setState] = React.useState({ busy: false, sentAt: null, error: '' });
  if (!contact) {
    if (status.kind !== 'cart' && status.kind !== 'checkout') return null;
    return <div style={{ fontSize: 13, color: T.soft, marginTop: 4 }}>No email or phone captured — can’t send a reminder.</div>;
  }
  const sentAt = state.sentAt || contact.abandonedEmailSentAt;
  const blocked = !contact.email ? 'Phone only — no email to send to.'
    : contact.unsubscribed ? 'Unsubscribed from emails.'
      : !contact.cartCount ? 'No saved cart to remind them about.' : null;
  const send = async () => {
    const consentNote = contact.consent ? '' : '\n\nThey didn’t tick “Email me with news and offers”.';
    if (!window.confirm(`Send the abandoned checkout email to ${contact.email} now?${consentNote}`)) return;
    setState({ busy: true, sentAt: null, error: '' });
    try {
      const res = await fetch('/api/admin/abandoned-email-send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: contact.key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send the email.');
      setState({ busy: false, sentAt: data.sentAt, error: '' });
    } catch (err) {
      setState({ busy: false, sentAt: null, error: err.message });
    }
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
      <span style={{ fontSize: 13 }}>
        {contact.name ? `${contact.name} · ` : ''}{contact.email || contact.key.replace(/^phone:/, '')}
        {!contact.consent && contact.email && <span style={{ color: T.soft }}> · not opted in</span>}
      </span>
      {blocked ? (
        // A phone-only shopper still gets the text button below.
        !contact.email && contact.phone ? null : <span style={{ fontSize: 13, color: T.soft }}>{blocked}</span>
      ) : (
        <button type="button" onClick={send} disabled={state.busy} style={{ ...S.btnOutline, height: 32, padding: '0 12px', fontSize: 12, opacity: state.busy ? 0.6 : 1 }}>
          {state.busy ? 'Sending…' : sentAt ? 'Send again' : 'Send abandoned checkout email'}
        </button>
      )}
      {sentAt && <span style={{ fontSize: 12, color: T.ink }}>Reminder sent {sinceIso(sentAt)}</span>}
      {state.error && <span style={{ fontSize: 12, color: '#a13d2b' }}>{state.error}</span>}
      <AbandonedSmsButton contactKey={contact.key} phone={contact.phone} smsStatus={contact.smsStatus} sentAt={contact.abandonedSmsSentAt} hasCart={Boolean(contact.cartCount)} />
    </div>
  );
}

function VisitorsTab({ refreshKey }) {
  const [visitors, setVisitors] = React.useState(null);
  const [error, setError] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [onlyTagged, setOnlyTagged] = React.useState(false);
  const [onlyReturning, setOnlyReturning] = React.useState(false);
  const [statusFilter, setStatusFilter] = React.useState('all');

  const load = React.useCallback(() => {
    setError('');
    fetch('/api/admin/visitors')
      .then((r) => r.json().then((d) => (r.ok ? d : Promise.reject(new Error(d.error || 'Could not load visitors.')))))
      .then((d) => setVisitors(d.visitors || []))
      .catch((err) => setError(err.message));
  }, []);
  React.useEffect(() => { load(); }, [load, refreshKey]);

  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return (visitors || []).filter((v) => {
      const params = v.params || {};
      if (onlyTagged && Object.keys(params).length === 0) return false;
      if (onlyReturning && !(v.visitNumber > 1)) return false;
      const j = v.journey;
      if (statusFilter === 'purchase' && !j?.purchased) return false;
      if (statusFilter === 'checkout' && !j?.checkoutAt) return false;
      if (statusFilter === 'cart' && !j?.cart?.length) return false;
      if (!q) return true;
      const hay = [v.source, v.landing, v.referrer, v.city, v.country, v.device, ...Object.entries(params).map(([k, val]) => `${k}=${val}`)]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [visitors, query, onlyTagged, onlyReturning, statusFilter]);

  const statusCounts = React.useMemo(() => {
    const list = visitors || [];
    return {
      all: list.length,
      cart: list.filter((v) => v.journey?.cart?.length).length,
      checkout: list.filter((v) => v.journey?.checkoutAt).length,
      purchase: list.filter((v) => v.journey?.purchased).length,
    };
  }, [visitors]);

  const topSources = React.useMemo(() => {
    const counts = new Map();
    for (const v of rows) counts.set(v.source || 'Direct', (counts.get(v.source || 'Direct') || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [rows]);

  return (
    <>
      <Section title="Visitors by source" action={<button type="button" onClick={load} style={S.btnOutline}>Refresh</button>}>
        {visitors === null && !error && <p style={{ color: T.soft, fontSize: 14 }}>Loading…</p>}
        {error && <p style={{ color: '#a13d2b', fontSize: 14 }}>{error}</p>}
        {visitors && topSources.length === 0 && <p style={{ color: T.soft, fontSize: 14 }}>No visitors recorded yet. New visits show up here from now on.</p>}
        {topSources.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {topSources.map(([source, count]) => (
              <button key={source} type="button" onClick={() => setQuery(source === query ? '' : source)} style={{ ...chip, cursor: 'pointer', background: query === source ? T.ink : 'rgba(0,0,0,0.05)', color: query === source ? T.white : T.ink }}>
                {source} · {count}
              </button>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Recent visitors (${rows.length}${visitors && rows.length !== visitors.length ? ` of ${visitors.length}` : ''})`}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {STATUS_FILTERS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => setStatusFilter(key)} style={{ ...chip, cursor: 'pointer', background: statusFilter === key ? T.ink : 'rgba(0,0,0,0.05)', color: statusFilter === key ? T.white : T.ink }}>
              {label} · {statusCounts[key]}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
          <input
            placeholder="Search source, page, city, utm_campaign=…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: 1, minWidth: 220, height: 40, padding: '0 12px', border: '1px solid rgba(0,0,0,0.12)', background: T.white, fontSize: 14 }}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: T.soft }}>
            <input type="checkbox" checked={onlyTagged} onChange={(e) => setOnlyTagged(e.target.checked)} />
            Only visits with URL parameters
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: T.soft }}>
            <input type="checkbox" checked={onlyReturning} onChange={(e) => setOnlyReturning(e.target.checked)} />
            Only returning visitors
          </label>
        </div>
        <div style={{ maxHeight: 640, overflowY: 'auto' }}>
          {rows.map((v) => {
            const params = Object.entries(v.params || {});
            const place = [v.city, v.region, v.country].filter(Boolean).join(', ');
            const j = v.journey;
            const status = visitorStatus(j);
            const scrolls = Object.entries(j?.scroll || {});
            return (
              <div key={`${v.sessionId}-${v.ts}`} style={visitorRow}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600 }}>{v.source || 'Direct'}<VisitTag n={v.visitNumber} /></span>
                  <span style={{ color: T.soft, fontSize: 13 }}>
                    {new Date(v.ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    {place && ` · ${place}`}{v.device && ` · ${v.device}`}
                  </span>
                </div>
                <div style={{ fontSize: 13, marginTop: 4 }}>
                  <span style={{ color: T.soft }}>Landed on </span>{v.landing || '/'}
                  {v.referrer && <span style={{ color: T.soft }}> · from <span title={v.referrer}>{v.referrer.length > 70 ? `${v.referrer.slice(0, 70)}…` : v.referrer}</span></span>}
                </div>
                <div style={{ fontSize: 14, marginTop: 6, fontWeight: 600, color: STATUS_COLORS[status.kind] }}>{status.text}</div>
                <VisitorEmailAction contact={v.contact} status={status} />
                {j?.cartSteps?.length > 0 && (
                  <div style={{ fontSize: 13, color: T.soft, marginTop: 4 }}>
                    Cart trail: {j.cartSteps.join(' → ')}
                  </div>
                )}
                {scrolls.length > 0 && (
                  <div style={{ fontSize: 13, color: T.soft, marginTop: 4 }}>
                    Scrolled {scrolls.map(([path, pct]) => `${path} ${pct}%`).join(' · ')}
                  </div>
                )}
                {params.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {params.map(([k, val]) => (
                      <span key={k} style={chip} title={`${k}=${val}`}>
                        <span style={{ color: T.soft }}>{k}</span>=<span>{val.length > 60 ? `${val.slice(0, 60)}…` : val}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}

function sinceIso(iso) {
  if (!iso) return null;
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hr ago`;
  return `${Math.round(hrs / 24)} days ago`;
}

function Section({ title, action, children }) {
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, gap: 12, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-0.01em', color: T.ink }}>{title}</p>
        {action}
      </div>
      {children}
    </div>
  );
}

// Serif title at the top of each screen (.admin-serif sets the font).
const pageTitle = { fontWeight: 400, fontSize: 36, lineHeight: 1.1, margin: 0, color: T.ink };
// White rounded card every section sits on.
const card = { background: T.white, borderRadius: T.radius, boxShadow: T.shadow, padding: 24, marginBottom: 20 };
// Segmented control (iOS style) for in-screen tabs.
const tabBar = { display: 'inline-flex', flexWrap: 'wrap', gap: 2, padding: 2, marginBottom: 24, background: 'rgba(118,118,128,0.12)', borderRadius: 9 };
const tabButton = { background: 'none', border: 'none', borderRadius: 7, padding: '6px 16px', fontSize: 13, fontWeight: 500, color: T.ink, cursor: 'pointer' };
const tabActive = { ...tabButton, background: T.white, fontWeight: 600, boxShadow: '0 1px 3px rgba(0,0,0,0.12), 0 1px 1px rgba(0,0,0,0.04)' };
const visitorRow = { padding: '14px 0', borderTop: `1px solid ${T.line}`, fontSize: 14 };
const chip = { display: 'inline-block', border: 'none', background: 'rgba(0,0,0,0.05)', padding: '5px 12px', fontSize: 13, fontWeight: 500, borderRadius: 999, wordBreak: 'break-all' };
const statGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16, marginBottom: 24 };
const statCard = { background: T.white, borderRadius: T.radius, boxShadow: T.shadow, padding: '20px 22px' };
const funnelGrid = { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 };
const rangeSelect = {
  height: 34, padding: '0 10px', border: '1px solid rgba(0,0,0,0.12)', borderRadius: 8, background: T.white,
  fontFamily: T.sans, fontSize: 12, color: T.ink, outline: 'none',
};
const orderHeadRow = {
  display: 'flex', gap: 12, padding: '0 0 10px', borderBottom: `1px solid ${T.line}`,
  fontSize: 12, fontWeight: 500, color: T.soft,
};
const orderRow = {
  display: 'flex', gap: 12, padding: '12px 0', borderBottom: `1px solid ${T.line}`,
  fontSize: 13, alignItems: 'center',
};
const reviewRow = { display: 'flex', gap: 16, alignItems: 'flex-start', padding: '14px 0', borderBottom: `1px solid ${T.line}` };
const deleteBtn = {
  fontSize: 13, fontWeight: 500, border: 'none', borderRadius: 980,
  background: 'rgba(255,59,48,0.1)', padding: '7px 14px', cursor: 'pointer', fontFamily: T.sans, flexShrink: 0, color: '#D70015',
};
const formInput = {
  width: '100%', height: 40, padding: '0 12px', border: '1px solid rgba(0,0,0,0.12)', borderRadius: 10, background: T.white,
  fontFamily: T.sans, fontSize: 14, color: T.ink, outline: 'none', boxSizing: 'border-box',
};
const formLabel = {
  display: 'block', fontSize: 12, fontWeight: 500, color: T.soft, marginBottom: 6,
};

const stageBarTrack = { display: 'flex', height: 10, width: '100%', background: T.paper, overflow: 'hidden', borderRadius: 999 };
const stageBarSeg = { height: '100%', transition: 'width .3s ease' };
// Lightest (browsing) to darkest (just purchased), same "further down the
// funnel = more solid" convention as the live-activity sparkline below.
// One entry per STAGE_LABELS key, in order.
const STAGE_BAR_COLORS = [
  'rgba(20,20,20,0.2)', 'rgba(20,20,20,0.4)',
  'rgba(20,20,20,0.65)', 'rgba(20,20,20,0.85)',
  'rgba(20,20,20,0.95)', T.accent,
];
// display is intentionally left out of these two and set in CSS instead
// (.visitor-head-row/.visitor-row below) — an inline `display` would always
// beat the mobile media query's `display: none` / `flex-wrap`, regardless
// of specificity.
const visitorHeadRow = {
  gap: 12, padding: '0 0 8px', borderBottom: `1px solid ${T.line}`,
  fontSize: 12, fontWeight: 500, color: T.soft,
};
const liveVisitorRow = {
  gap: 12, padding: '10px 0', borderBottom: `1px solid ${T.line}`,
  fontSize: 13, alignItems: 'center',
};
