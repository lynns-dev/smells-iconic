import React from 'react';
import { T } from '../lib/adminTheme';

// Admin → Dashboard: estimated cart activity and separately recorded friction signals.

const RANGES = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days']];

function ago(ts) {
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function CartFunnelReport({ refreshKey }) {
  const [range, setRange] = React.useState('today');
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    let cancelled = false;
    setError('');
    fetch(`/api/admin/cart-funnel?range=${range}`, { cache: 'no-store' })
      .then((r) => r.json().then((d) => (r.ok ? d : Promise.reject(new Error(d.error || 'Could not load the report.')))))
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [range, refreshKey]);

  const report = data?.range === range ? data : null;
  const steps = report?.steps || [];
  const activityCount = Math.max(0, ...steps.map((step) => step.count));

  return (
    <div style={card}>
      <div style={head}>
        <p style={{ margin: 0, fontSize: 19, fontWeight: 500, color: T.ink }}>Cart &amp; checkout activity</p>
        <select value={range} onChange={(e) => setRange(e.target.value)} style={select}>
          {RANGES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>

      {error && <p style={{ color: '#a13d2b', fontSize: 14 }}>{error}</p>}
      {!report && !error && <p style={{ color: T.soft, fontSize: 14 }}>Loading…</p>}

      {report && (
        <>
          <p style={{ color: T.soft, fontSize: 13, lineHeight: 1.5, margin: '0 0 12px' }}>
            These are estimated step counts, not new add-to-carts. Later steps can count toward earlier ones, including for returning carts. The steps don’t show how many shoppers abandoned checkout.
          </p>
          {activityCount === 0 ? (
            <p style={{ color: T.soft, fontSize: 13 }}>No cart or checkout steps recorded for this period.</p>
          ) : (
            <div>
              {steps.map((step) => (
                <div key={step.key} style={stepRow}>
                  <div className="cf-label" style={{ flex: '0 0 200px', fontSize: 13 }}>
                    {step.key === 'added' ? 'Cart activity (estimated)' : step.label}
                  </div>
                  <div aria-hidden="true" style={{ flex: 1, height: 22, background: T.paper }}>
                    <div style={{ height: '100%', width: `${(step.count / activityCount) * 100}%`, background: T.ink }} />
                  </div>
                  <div style={{ flex: '0 0 44px', textAlign: 'right', fontSize: 14, fontWeight: 600 }}>{step.count}</div>
                </div>
              ))}
            </div>
          )}

          <p style={subhead}>Recorded friction signals</p>
          <p style={{ color: T.soft, fontSize: 13, lineHeight: 1.5, margin: '0 0 8px' }}>A shopper can trigger multiple signals and still buy.</p>
          {report.reasons.length === 0 ? (
            <p style={{ color: T.soft, fontSize: 13 }}>No cart closes, item removals, rejected codes, or failed payments recorded for this period.</p>
          ) : (
            <div>
              {report.reasons.map((r) => (
                <div key={r.label} style={reasonRow}>
                  <span>{r.label}</span>
                  <span style={{ fontWeight: 600 }}>{r.count}</span>
                </div>
              ))}
            </div>
          )}

          {report.recent.length > 0 && (
            <>
              <p style={subhead}>Recent friction signals</p>
              <div>
                {report.recent.slice(0, 12).map((e) => (
                  <div key={`${e.ts}-${e.visitorId}-${e.kind}`} style={recentRow}>
                    <div style={{ fontSize: 13 }}>{e.reason}</div>
                    <div style={{ fontSize: 12, color: T.soft, marginTop: 2 }}>
                      {[
                        ago(e.ts),
                        e.cart?.length ? e.cart.join(', ') : null,
                        Number.isFinite(e.subtotal) ? `$${e.subtotal.toFixed(2)}` : null,
                        Number.isFinite(e.dwellSec) ? `cart open ${e.dwellSec}s` : null,
                        e.device,
                        e.path,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
      <style jsx>{`
        @media (max-width: 600px) {
          :global(.cf-label) { flex: 1 1 100% !important; }
        }
      `}</style>
    </div>
  );
}

const card = { background: T.white, borderRadius: T.radius, boxShadow: T.shadow, padding: 24, marginBottom: 20 };
const head = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, gap: 12, flexWrap: 'wrap' };
const select = { height: 34, padding: '0 10px', border: '1px solid rgba(0,0,0,0.12)', borderRadius: 8, background: T.white, fontFamily: T.sans, fontSize: 12, color: T.ink, outline: 'none' };
const stepRow = { display: 'flex', alignItems: 'center', gap: 12, padding: '6px 0', flexWrap: 'wrap' };
const subhead = { fontSize: 12, letterSpacing: '0.06em', textTransform: 'uppercase', color: T.soft, margin: '24px 0 8px' };
const reasonRow = { display: 'flex', justifyContent: 'space-between', gap: 16, padding: '8px 0', borderBottom: `1px solid ${T.line}`, fontSize: 13 };
const recentRow = { padding: '8px 0', borderBottom: `1px solid ${T.line}` };
