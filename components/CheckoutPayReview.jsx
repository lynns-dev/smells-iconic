import React from 'react';
import { checkoutArrivalWindow, countdownLabel } from '../lib/checkoutArrivalWindow.mjs';
import { T } from '../lib/theme';
import { thumbImages } from '../lib/products';

const formatDate = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const heading = { color: T.ink, fontFamily: T.sans, fontSize: 18, fontWeight: 700, lineHeight: '24px', margin: 0 };

function Arrival({ eligible, fallback }) {
  const [now, setNow] = React.useState(null);
  React.useEffect(() => {
    if (!eligible) return undefined;
    let timer;
    const tick = () => {
      clearTimeout(timer);
      const current = new Date();
      setNow(current);
      timer = setTimeout(tick, 60_000 - current.getTime() % 60_000);
    };
    tick();
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [eligible]);
  const windowDates = eligible && now ? checkoutArrivalWindow(now) : null;
  if (!eligible) return fallback
    ? <p style={{ color: T.soft, fontSize: 14, lineHeight: 1.5, margin: '0 0 12px' }}>Delivery estimate: {fallback}.</p>
    : null;
  return (
    <div style={{ marginBottom: 12 }}>
      <p style={{ color: T.ink, fontSize: 14, fontWeight: 600, lineHeight: 1.4, margin: 0 }}>Arrival by</p>
      <h2 data-testid="pay-delivery-window" style={{ ...heading, marginTop: 2 }}>
        {windowDates
          ? `${formatDate.format(windowDates.first)} to ${formatDate.format(windowDates.last)}`
          : '4–7 days from processing'}
      </h2>
      {windowDates && <p data-testid="pay-delivery-countdown" style={{ color: T.ink, fontSize: 14, lineHeight: 1.5, margin: '4px 0 0' }}>
        If you order in {countdownLabel(windowDates.cutoff.getTime() - now.getTime())}
      </p>}
    </div>
  );
}

export default function CheckoutPayReview({ items, total, provisional, arrivalEligible, deliveryFallback }) {
  return (
    <section aria-label="Delivery and order review" data-testid="checkout-pay-review"
      style={{ padding: 16, border: `1px solid ${T.line}`, borderRadius: 6, margin: '16px 0 12px', color: T.ink, background: '#fafafa' }}>
      <Arrival eligible={arrivalEligible} fallback={deliveryFallback} />
      <ul role="list" aria-label="Items in your order" style={{ display: 'grid', gap: 8, listStyle: 'none', padding: 0, margin: '0 0 12px', color: T.ink }}>
        {items.map(item => {
          const { id, name, size, quantity } = item;
          const thumbnail = thumbImages(item)?.[0];
          return (
            <li key={id} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 14, lineHeight: 1.4 }}>
              {thumbnail && <img src={thumbnail} alt="" width={44} height={44} decoding="async"
                style={{ flexShrink: 0, display: 'block', objectFit: 'contain', borderRadius: 4, background: '#f4efec' }} />}
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{name}{size && <small style={{ display: 'block', color: T.soft }}>{size}</small>}</span>
              <span style={{ flexShrink: 0 }}>Qty {quantity}</span>
            </li>
          );
        })}
      </ul>
      <div aria-live="polite" aria-atomic="true" data-testid="checkout-pay-total"
        style={{ ...heading, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '4px 12px', borderTop: `1px solid ${T.line}`, paddingTop: 12 }}>
        <span>{provisional ? 'Estimated total' : 'Order total'}</span>
        <strong>${total.toFixed(2)}</strong>
      </div>
    </section>
  );
}
