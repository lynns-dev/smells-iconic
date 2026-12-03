import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { T } from '../lib/theme';
import { activePromo } from '../lib/promos';
import { christmasBodySprayDeliveryActive, CHRISTMAS_BODY_SPRAY_COPY, isBodySprayLine } from '../lib/bodySprayPolicy';

// Thin reassurance strip above the nav on every storefront page: two
// columns with an icon each. Same icons as the checkout's reassurance row.
function ShipIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 7l9-4 9 4-9 4-9-4Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3 7v10l9 4 9-4V7M12 11v10" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function ReturnIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 12a8 8 0 1 1 2.34 5.66" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M4 8v4h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function TopBanner({ forcePromo = false } = {}) {
  // Checked after mount rather than during render: storefront pages are
  // statically built, so a render-time check would freeze whatever was
  // running at build time into the HTML.
  // The homepage puts the sale in its own announcement bar instead.
  const { pathname, query } = useRouter();
  const sprayPdp = pathname === '/product/[id]' && isBodySprayLine(query.id);
  const [holidayDelivery, setHolidayDelivery] = useState(false);
  const [promo, setPromo] = useState(null);
  useEffect(() => {
    const refreshPromo = () => { setPromo(activePromo() || { code: 'ICONIC15', type: 'percent', value: 15, banner: '15% OFF ELIGIBLE ITEMS — USE CODE ICONIC15' }); };
    const refresh = () => { refreshPromo(); setHolidayDelivery(christmasBodySprayDeliveryActive()); };
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
    {holidayDelivery && <div style={{ ...styles.promo, lineHeight: 1.45 }}>{CHRISTMAS_BODY_SPRAY_COPY}</div>}
    {!holidayDelivery && !sprayPdp && promo && (forcePromo || pathname !== '/') && <div style={styles.promo}>{promo.banner}</div>}
    <div className="top-banner" style={styles.bar}>
      <div className="top-banner-item" style={styles.item}><ShipIcon /><span>Free Shipping on Every Order</span></div>
      <div className="top-banner-item" style={styles.item}><ReturnIcon /><span>45-Day Money-Back Guarantee</span></div>
      <style jsx>{`
        @media (max-width: 680px) {
          .top-banner { gap: 12px !important; padding: 8px 12px !important; }
          .top-banner :global(.top-banner-item) { font-size: 10px !important; letter-spacing: 0.06em !important; gap: 6px !important; }
        }
      `}</style>
    </div>
    </>
  );
}

const styles = {
  promo: {
    background: T.blush, color: T.ink, padding: '8px 16px', textAlign: 'center',
    fontFamily: T.sans, fontSize: 11, fontWeight: 700, letterSpacing: '0.14em',
    textTransform: 'uppercase', lineHeight: 1.3,
  },
  bar: {
    display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, alignItems: 'center',
    background: T.ink, color: T.white, padding: '9px 40px',
  },
  item: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
    fontFamily: T.sans, fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase',
    textAlign: 'center', lineHeight: 1.3,
  },
};
