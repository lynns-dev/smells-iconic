import React from 'react';
import { useRouter } from 'next/router';
import { consumePixelPaymentEmail, clearPixelPaymentEmail } from '../lib/fbPixel';
import { syncAdsPreference } from '../lib/adsPreference';
import { trackVerifiedPurchase } from '../lib/browserPurchase';
import { clearCheckoutProgress } from '../lib/checkoutProgress';
import { clearFirstOrderPaymentContext } from '../lib/firstOrderMist';
export default function StripeReturn() {
  const router = useRouter();
  const [message, setMessage] = React.useState('Confirming your payment…');
  React.useEffect(() => {
    if (!router.isReady) return;
    let cancelled = false; let timer; let attempts = 0; let pending = false;
    async function check() {
      try { const response = await fetch(`/api/stripe/status?session_id=${encodeURIComponent(router.query.session_id || '')}`); const data = await response.json(); if (cancelled) return;
        if (response.ok && data.state === 'paid' && data.purchase) {
          // The status request has verified the paid session. Clean the address
          // before any Pixel initialization/event, without redirecting again.
          window.history.replaceState(window.history.state, '', '/stripe-return');
          await syncAdsPreference();
          consumePixelPaymentEmail(router.query.session_id);
          trackVerifiedPurchase(data.purchase);
          try { sessionStorage.setItem('si-purchase', JSON.stringify(data.purchase)); } catch { /* Storage must not block a paid order. */ }
           clearCheckoutProgress(); clearFirstOrderPaymentContext(); router.replace('/success'); return; }
        if (response.ok && data.state === 'not_paid') { clearPixelPaymentEmail(); setMessage('Your payment did not go through. You can return to checkout to try again.'); return; }
        if (response.ok) pending = data.state === 'pending';
        setMessage(pending ? 'Your payment is processing. Please do not pay again.' : 'We are confirming your payment. Please wait; do not pay again.');
      } catch { if (!cancelled && !pending) setMessage('We are confirming your payment. Please do not pay again.'); }
      if (!cancelled && ++attempts < 12) timer = setTimeout(check, 5000);
      else if (!cancelled && !pending) setMessage('Confirmation is taking longer than usual. Please contact customer support before trying another payment.');
    }
    check(); return () => { cancelled = true; clearTimeout(timer); };
  }, [router.isReady, router.query.session_id]);
  return <main style={{ padding: 60, textAlign: 'center' }}><h1>{message}</h1><a href="/">Return to store</a></main>;
}
