import React from 'react';
import { loadStripe } from './StripeCheckoutButton';
import { exposedExperiments } from '../lib/experiments';
import { paymentFetch } from '../lib/paymentFetch';
import { T } from '../lib/theme';
import { canConfirmWalletShipping } from '../lib/stripeExpressCheckout';

export default function ExpressStripeCheckout({ amount, items, discountCode, freeShipping, getContext, disabled, onBusy, onAvailable }) {
  const [available, setAvailable] = React.useState(false);
  const [error, setError] = React.useState('');
  const mount = React.useRef(null);
  const latest = React.useRef(null);
  const key = JSON.stringify([amount, items.map(i => [i.id, i.quantity, i.price]), discountCode, freeShipping]);
  latest.current = { key, amount, items, discountCode, freeShipping, getContext, disabled, onBusy, onAvailable };

  React.useEffect(() => {
    const pk = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    if (!pk || process.env.NEXT_PUBLIC_STRIPE_EXPRESS_EARLY_ENABLED === 'false') return;
    const order = latest.current;
    if (!order.items.length || !Number.isFinite(order.amount) || order.amount <= 0) return;
    let closed = false;
    let confirming = false;
    let express;
    setAvailable(false);
    setError('');
    order.onAvailable?.(false);

    async function initialize() {
      const Stripe = await loadStripe();
      if (closed || latest.current.key !== key) return;
      const data = await paymentFetch('/api/stripe/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...order.getContext(), checkoutFlow: 'express', amount: order.amount,
          items: order.items, discountCode: order.discountCode, freeShipping: order.freeShipping,
          shippingProtection: 0, experiments: exposedExperiments(),
          experimentDevice: window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop',
        }),
      });
      if (!data.ok || closed || latest.current.key !== key) return;
      const { clientSecret } = await data.json();
      if (!clientSecret || closed || !mount.current || latest.current.key !== key) return;
      const sdk = Stripe(pk).initCheckoutElementsSdk({ clientSecret });
      const loaded = await sdk.loadActions();
      if (loaded.type !== 'success' || closed || !mount.current || latest.current.key !== key) return;
      express = sdk.createExpressCheckoutElement({ buttonHeight: 48, layout: { maxColumns: 3, maxRows: 2 } });
      express.on('ready', event => {
        if (closed || latest.current.key !== key) return;
        const methods = event.availablePaymentMethods;
        const shown = Object.values(methods || {}).some(value => value === true);
        setAvailable(shown);
        latest.current.onAvailable?.(shown);
      });
      express.on('loaderror', () => {
        if (closed) return;
        setAvailable(false);
        latest.current.onAvailable?.(false);
      });
      express.on('confirm', async event => {
        if (closed || confirming || latest.current.disabled || latest.current.key !== key) {
          event.paymentFailed?.({ reason: 'fail' });
          return;
        }
        if (!canConfirmWalletShipping(event)) {
          event.paymentFailed?.({ reason: 'invalid_shipping_address', message: 'Check the delivery address saved in your wallet, or pay by card.' });
          setError('Check the delivery address saved in your wallet, or pay by card.');
          return;
        }
        confirming = true;
        setError('');
        latest.current.onBusy?.(true);
        try {
          const result = await loaded.actions.confirm({ expressCheckoutConfirmEvent: event });
          if (result.type === 'error') throw new Error(result.error.message);
          if (result.type !== 'success' || !result.session?.id) throw new Error('Could not verify this payment. Check your wallet before trying again.');
          window.location.assign(`/stripe-return?session_id=${encodeURIComponent(result.session.id)}`);
        } catch (err) {
          event.paymentFailed?.({ reason: 'fail' });
          if (!closed) setError(err.message || 'Express payment did not complete. Please try again or pay by card.');
        } finally {
          confirming = false;
          if (!closed) latest.current.onBusy?.(false);
        }
      });
      express.mount(mount.current);
    }

    const timer = setTimeout(() => {
      initialize().catch(() => {
        if (closed) return;
        setAvailable(false);
        latest.current.onAvailable?.(false);
      });
    }, 350);
    return () => {
      closed = true;
      clearTimeout(timer);
      express?.destroy();
      if (confirming) order.onBusy?.(false);
    };
  }, [key]);

  // Stripe measures the host as it decides which buttons fit. Keep the
  // pending mount measurable on cold loads without showing an empty row.
  return <div style={{ position: 'relative' }}><section aria-label="Express checkout" aria-hidden={!available}
    style={available ? { marginBottom: 20 } : { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0, pointerEvents: 'none' }}>
    <p style={{ fontSize: 12, color: T.soft, textAlign: 'center', margin: '0 0 10px' }}>Express checkout</p>
    <div ref={mount} style={{ minHeight: 48 }} />
    {error && <p role="alert" style={{ margin: '8px 0', color: '#a13d2b' }}>{error}</p>}
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, color: T.soft, fontSize: 12 }}>
      <span style={{ flex: 1, height: 1, background: T.line }} /><span>OR</span><span style={{ flex: 1, height: 1, background: T.line }} />
    </div>
  </section></div>;
}
