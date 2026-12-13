import { isRecoveryCode } from '../lib/checkoutRecoveryCode';
import React from 'react';
import { loadStripe } from '../lib/stripeJs';
import { paymentFetch } from '../lib/paymentFetch';
import { exposedExperiments } from '../lib/experiments';
import { getVisitorId } from '../lib/session';
import { T } from '../lib/theme';
import { firstOrderStripeTotalMatches, walletShipping } from '../lib/stripeExpressCheckout';

const CARD_STARTUP_TIMEOUT_MS = 8_000;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cartKey = p => JSON.stringify([Math.round(p.amount * 100), p.items, p.discountCode, p.freeShipping, p.firstOrderMistEmail]);
const stripeAddress = (a = {}) => ({
  name: a.name?.trim(),
  address: {
    line1: a.address?.trim(), line2: a.apt?.trim() || '',
    city: a.city?.trim(), state: a.state?.trim(), postal_code: a.zip?.trim(),
    country: a.state === 'PR' ? 'PR' : 'US',
  },
});

export default function DeferredStripePayment({ getPayload, getBillingAddress, submitRef, onReady, onBusy, onError, disabled, walletMounted, startImmediately = false }) {
  const mount = React.useRef(null);
  const latest = React.useRef(null);
  const control = React.useRef(null);
  const confirming = React.useRef(false);
  const startRef = React.useRef(null);
  const [retry, setRetry] = React.useState(0);
  const [failed, setFailed] = React.useState('');
  const [connected, setConnected] = React.useState(null);
  const payload = getPayload();
  const key = cartKey(payload);
  const email = emailPattern.test(payload.email?.trim()) ? payload.email.trim() : null;
  const shipping = stripeAddress(payload.shipping);
  const shippingKey = walletShipping(shipping) ? JSON.stringify(shipping) : '';
  latest.current = { key, getPayload, getBillingAddress, onReady, onBusy, onError, disabled, startImmediately };

  React.useEffect(() => {
    let closed = false;
    let startupFailed = false;
    let elementReady = false;
    let usable = false;
    let payment, deadline, fallback;
    const request = new AbortController();
    const active = () => !closed && !startupFailed && latest.current.key === key;
    const dispose = () => {
      const old = payment;
      payment = undefined;
      try { old?.destroy(); } catch { /* Provider can have already torn down the iframe. */ }
    };
    const myControl = { key, actions: null, updates: Promise.resolve(), savedPhone: '', email: null, shippingKey: '', paymentMethod: 'card' };
    control.current = myControl;
    submitRef.current = null;
    latest.current.onReady(false);
    setFailed('');
    setConnected(null);
    const fail = message => {
      if (!active() || (usable && confirming.current)) return;
      startupFailed = true;
      clearTimeout(deadline);
      request.abort();
      dispose();
      submitRef.current = null;
      setConnected(null);
      latest.current.onReady(false);
      setFailed(message);
    };
    const revealWhenReady = () => {
      if (!active() || usable || !elementReady || !myControl.actions || !submitRef.current) return;
      usable = true;
      clearTimeout(deadline);
      setConnected(myControl);
      latest.current.onReady(true);
    };
    async function open() {
      const publicKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
      if (!publicKey) throw new Error('Payment fields are temporarily unavailable.');
      const { amount, items, discountCode, freeShipping, eventId, url, attribution, sessionId, firstOrderMistEmail } = latest.current.getPayload();
      // Stripe.js and the verified cart quote do not depend on each other.
      const [Stripe, response] = await Promise.all([loadStripe(), paymentFetch('/api/stripe/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: request.signal,
        body: JSON.stringify({ checkoutFlow: 'delivery', amount, items, discountCode, freeShipping, shippingProtection: 0,
          eventId, url, attribution, sessionId, firstOrderMistEmail, visitorId: getVisitorId(), experiments: exposedExperiments(),
          experimentDevice: window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop' }),
      })]);
      if (!active()) return;
      const data = await response.json();
      if (!active()) return;
      if (!response.ok || !data.clientSecret || !data.deliveryReference || !data.sessionId) throw new Error(data.error || 'Could not connect payment fields.');
      const sdk = Stripe(publicKey).initCheckoutElementsSdk({
        clientSecret: data.clientSecret,
        elementsOptions: {
          loader: 'never', savedPaymentMethod: { enableSave: 'never' },
          appearance: { theme: 'stripe', variables: {
            colorPrimary: T.ink, colorText: '#000', colorTextSecondary: '#000', colorTextPlaceholder: '#000',
            labelColorText: '#000', colorBackground: '#fff', colorDanger: '#a13d2b',
            fontFamily: 'Arial, sans-serif', fontSizeBase: '15px', borderRadius: '8px', spacingUnit: '4px',
          }, rules: {
            '.Input': { border: '1px solid #b8b8b8', boxShadow: 'none', padding: '13px 12px' },
            '.Input:focus': { borderColor: T.ink, boxShadow: `0 0 0 1px ${T.ink}` },
            '.Label': { fontSize: '13px', marginBottom: '6px' }, '.Block': { boxShadow: 'none' },
          }},
        },
      });
      // Let Stripe paint while its confirmation actions boot. The form stays
      // hidden and Pay remains disabled until both are ready and the total matches.
      const actionsReady = sdk.loadActions();
      // Observe an early rejection even if the preceding mount throws.
      actionsReady.catch(() => {});
      payment = sdk.createPaymentElement({
        // Show every eligible Stripe method without a separate More menu.
        // A shortcut in the express row isn't a prerequisite for availability.
        layout: { type: 'accordion', defaultCollapsed: false, radios: 'if_multiple', visibleAccordionItemsCount: 0 },
        paymentMethodOrder: ['card'],
        fields: {
          billingDetails: { name: 'never', address: 'never' },
          card: { billingDetails: { name: 'always', address: 'never' } },
        },
      });
      payment.on('change', event => {
        if (active() && event.value?.type) myControl.paymentMethod = event.value.type;
      });
      payment.on('loaderror', e => fail(e.error?.message || 'Payment fields could not connect. Please retry.'));
      payment.on('ready', () => {
        elementReady = true;
        revealWhenReady();
      });
      payment.mount(mount.current);
      const loaded = await actionsReady;
      if (!active()) return;
      if (loaded.type !== 'success') throw new Error(loaded.error?.message || 'Could not connect payment fields.');
      myControl.actions = loaded.actions;
      const checkTotal = () => {
        const { total, currency } = loaded.actions.getSession();
        // The storefront already displays the canonical USD total in its summary.
        if (currency?.toLowerCase() !== 'usd' || total?.total?.minorUnitsAmount !== Math.round(latest.current.getPayload().amount * 100)) {
          throw new Error('Your order total changed. Refresh checkout before paying.');
        }
      };
      // A discounted shared session also offers a Stripe shipping rate. It
      // might not be selected until delivery is entered, so confirm the full
      // amount after that instead of blocking the card form from mounting.
      if (!firstOrderMistEmail && !isRecoveryCode(discountCode)) checkTotal();
      submitRef.current = async () => {
        const state = latest.current;
        if (!active() || !usable || state.disabled || confirming.current) return;
        const current = state.getPayload();
        const delivery = stripeAddress(current.shipping);
        const billing = state.getBillingAddress();
        if (!emailPattern.test(current.email?.trim()) || !walletShipping(delivery)) {
          state.onError('Enter your email and complete shipping address before paying.');
          return;
        }
        if (!billing) { state.onError('Enter your billing address or use your shipping address.'); return; }
        confirming.current = true;
        state.onBusy(true);
        state.onError('');
        try {
          await myControl.updates;
          if (closed || latest.current.key !== key) return;
          const phone = String(current.shipping?.phone || '').trim().slice(0, 40);
          if (phone !== myControl.savedPhone) {
            const saved = await fetch('/api/stripe/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ checkoutFlow: 'delivery_phone', deliveryReference: data.deliveryReference, sessionId: data.sessionId, phone }) });
            if (!saved.ok) throw new Error('Could not save the optional phone number. Please try again.');
            myControl.savedPhone = phone;
          }
          if (closed || latest.current.key !== key) return;
          if (current.firstOrderMistEmail || isRecoveryCode(current.discountCode)) {
            if (!await firstOrderStripeTotalMatches(loaded.actions, current.amount)) {
              throw new Error('Stripe shows a different total. Return to delivery to review your bag before paying.');
            }
          } else checkTotal();
          if (closed || latest.current.key !== key) return;
          const billingContact = stripeAddress(billing);
          // Stripe collects the name for cards. Supply only the address for
          // cards so we don't overwrite the name typed in the Payment Element.
          const billingAddress = myControl.paymentMethod === 'card' ? { address: billingContact.address } : billingContact;
          const result = await loaded.actions.confirm({
            email: current.email.trim(), shippingAddress: delivery, billingAddress,
          });
          if (result.type !== 'success' || !result.session?.id) throw new Error(result.error?.message || 'Payment could not complete. Please try again.');
          window.location.assign(`/stripe-return?session_id=${encodeURIComponent(result.session.id)}`);
        } catch (err) {
          if (!closed) state.onError(err.message || 'Payment could not complete. Please try again.');
        } finally {
          confirming.current = false;
          state.onBusy(false);
        }
      };
      revealWhenReady();
    }
    let started = false;
    const start = () => {
      if (!active() || started) return;
      started = true;
      clearTimeout(fallback);
      deadline = setTimeout(() => fail('Payment is taking longer than expected. Please retry.'), CARD_STARTUP_TIMEOUT_MS);
      open().catch(e => fail(e.message || 'Could not connect payment fields.'));
    };
    // Give Express first use of Stripe's wallet initialization on cold loads.
    // The card form still starts if the optional wallet request is slow.
    startRef.current = start;
    if (walletMounted && !latest.current.startImmediately) {
      fallback = setTimeout(start, 1550);
      walletMounted.then(start);
    } else start();
    return () => {
      closed = true;
      if (startRef.current === start) startRef.current = null;
      clearTimeout(fallback);
      clearTimeout(deadline);
      request.abort();
      dispose();
      submitRef.current = null;
    };
  }, [key, retry, submitRef, walletMounted]);

  React.useEffect(() => {
    if (startImmediately) startRef.current?.();
  }, [startImmediately]);

  // Update Stripe's eligibility without replacing the mounted card fields.
  React.useEffect(() => {
    if (!connected || connected !== control.current || connected.key !== key) return;
    const timer = setTimeout(() => {
      connected.updates = connected.updates.then(async () => {
        if (connected !== control.current || confirming.current || latest.current.key !== key) return;
        if (connected.email !== email) {
          const result = await connected.actions.updateEmail(email);
          if (result.type === 'success') connected.email = email;
        }
        if (connected !== control.current || confirming.current || latest.current.key !== key) return;
        if (connected.shippingKey !== shippingKey) {
          const result = await connected.actions.updateShippingAddress(shippingKey ? JSON.parse(shippingKey) : null);
          if (result.type === 'success') connected.shippingKey = shippingKey;
        }
      }).catch(() => { /* Confirm still receives the latest completed form. */ });
    }, 350);
    return () => clearTimeout(timer);
  }, [connected, key, email, shippingKey]);

  const visible = connected?.key === key && !failed;
  return <div style={{ border: '1px solid #aaa', borderRadius: 6, padding: 13, background: '#fff', position: 'relative' }}>
    <div ref={mount} inert={visible ? undefined : ''} aria-hidden={!visible}
      style={visible ? { minHeight: 108 } : { minHeight: 108, opacity: 0, position: 'absolute', left: 13, right: 13, pointerEvents: 'none' }} />
    {!visible && (failed ? <>
      <p role="alert" style={{ margin: '0 0 10px' }}>{failed}</p>
      <button type="button" onClick={() => { onError(''); setRetry(n => n + 1); }} disabled={disabled}>Retry payment fields</button>
    </> : <p role="status" style={{ minHeight: 108, boxSizing: 'border-box', margin: 0 }}>Loading secure payment options…</p>)}
  </div>;
}
