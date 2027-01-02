import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Header from '../components/Header';
import Marquee from '../components/Marquee';
import Footer from '../components/Footer';
import { syncAdsPreference } from '../lib/adsPreference';
import { trackVerifiedPurchase } from '../lib/browserPurchase';
import { useCart } from '../lib/useCart';
import { T, S } from '../lib/theme';
import { trackCart } from '../lib/cartTracking';

export default function SuccessPage() {
  const router = useRouter();
  const { clear } = useCart();

  React.useEffect(() => {
    if (!router.isReady) return;

    // Redirect-based "or pay another way" methods (Cash App Pay, Klarna,
    // Afterpay, Affirm) land here with a redirect_status query param —
    // card/PayPal never set one. Anything other than "succeeded" means the
    // customer bailed on or was declined by the provider; send them back to
    // checkout (their cart is untouched) instead of showing a thank-you.
    const { redirect_status: redirectStatus } = router.query;
    if (redirectStatus && redirectStatus !== 'succeeded') {
      router.replace('/checkout?payment_error=1');
      return;
    }

    if (window.location.search || window.location.hash) window.history.replaceState(window.history.state, '', '/success');
    clear();

    const raw = sessionStorage.getItem('si-purchase');
    if (!raw) return;
    sessionStorage.removeItem('si-purchase');
    let purchase = null;
    try { purchase = JSON.parse(raw); } catch { /* ignore */ }
    trackCart('purchased', { subtotal: Number(purchase?.amount) || undefined });
    try {
      if (!purchase) throw new Error('no purchase');
      void syncAdsPreference().then(()=>trackVerifiedPurchase(purchase));
    } catch {
      // malformed sessionStorage value — nothing to track
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  return (
    <div>
      <Header cartCount={0} onCartClick={() => {}} />
      <section style={{ maxWidth: 640, margin: '0 auto', padding: '120px 40px', textAlign: 'center' }}>
        <p style={S.label}>Thank you</p>
        <h1 style={{ fontFamily: T.display, fontWeight: 400, fontSize: 'clamp(38px,5vw,60px)', margin: '16px 0 20px' }}>Your character is <span style={S.it}>on its way.</span></h1>
        <p style={{ color: T.soft, fontSize: 16, marginBottom: 34 }}>We’ve received your order and sent a confirmation to your email.</p>
        <Link href="/" style={S.btnOutline}>Return home</Link>
      </section>
      <Marquee />
      <Footer />
    </div>
  );
}
