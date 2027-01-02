import { rememberPixelPaymentEmail } from '../lib/fbPixel';
import { isRecoveryCode } from '../lib/checkoutRecoveryCode';
import React from 'react';
import { loadStripe } from '../lib/stripeJs';
import { paymentFetch } from '../lib/paymentFetch';
import { exposedExperiments } from '../lib/experiments';
import { getVisitorId } from '../lib/session';
import { T } from '../lib/theme';
import { firstOrderStripeTotalMatches, walletShipping } from '../lib/stripeExpressCheckout';

const CARD_STARTUP_TIMEOUT_MS = 15_000;
const STARTUP_FALLBACK = 'Payment is temporarily unavailable. Your bag is saved.';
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

export default function DeferredStripePayment({ getPayload, getBillingAddress, submitRef, onReady, onBusy, onError, disabled, onComplete, onStartupError, validateRef }) {
  const mount = React.useRef(null);
  const latest = React.useRef(null);
  const control = React.useRef(null);
  const confirming = React.useRef(false);
  const [retry, setRetry] = React.useState(0);
  const [failed, setFailed] = React.useState(null);
  const retriedAfterLimit = React.useRef(null);
  const [entry, setEntry] = React.useState(null);
  const [connected, setConnected] = React.useState(null);
  const payload = getPayload();
  const key = cartKey(payload);
  const email = emailPattern.test(payload.email?.trim()) ? payload.email.trim() : null;
  const shipping = stripeAddress(payload.shipping);
  const shippingKey = walletShipping(shipping) ? JSON.stringify(shipping) : '';
  latest.current = { key, getPayload, getBillingAddress, onReady, onBusy, onError, disabled, onComplete, onStartupError };

  React.useEffect(() => {
    let closed = false;
    let startupFailed = false;
    let elementReady = false;
    let usable = false;
    let payment, deadline, cooldownTimer;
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
    validateRef.current = null;
    latest.current.onReady(false);
    latest.current.onComplete(false);
    latest.current.onStartupError(false);
    setEntry(null);
    setFailed(null);
    setConnected(null);
    const fail = (message, waitSeconds = 0) => {
      if (!active() || (usable && confirming.current)) return;
      startupFailed = true;
      clearTimeout(deadline);
      request.abort();
      dispose();
      submitRef.current = null;
      setConnected(null);
      latest.current.onReady(false);
      setEntry(null);
      validateRef.current = null;
      latest.current.onComplete(false);
      latest.current.onStartupError(true);
      setFailed({ message, coolingDown: waitSeconds > 0 });
      if (waitSeconds) {
        cooldownTimer = setTimeout(() => {
          if (closed || latest.current.key !== key) return;
          if (retriedAfterLimit.current !== key) {
            retriedAfterLimit.current = key;
            setRetry(n => n + 1);
          } else {
            setFailed({ message, coolingDown: false });
          }
        }, waitSeconds * 1000);
      }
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
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Stripe-Migration-Client': '1' }, signal: request.signal,
        body: JSON.stringify({ checkoutFlow: 'delivery', amount, items, discountCode, freeShipping, shippingProtection: 0,
          eventId, url, attribution, sessionId, firstOrderMistEmail, visitorId: getVisitorId(), experiments: exposedExperiments(),
          experimentDevice: window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop' }),
      })]);
      if (!active()) return;
      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After')) || 60;
        fail(STARTUP_FALLBACK, Math.min(3600, Math.max(1, seconds)));
        return;
      }
      const data = await response.json();
      if (!active()) return;
      if (!response.ok || !data.clientSecret || !data.deliveryReference || !data.sessionId) {
        // Only price/eligibility messages are useful to shoppers during setup.
        fail([400, 409].includes(response.status) && data.error ? data.error : STARTUP_FALLBACK);
        return;
      }
      const sdk = Stripe(data.publishableKey || publicKey).initCheckoutElementsSdk({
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
      // Let shoppers enter payment details as soon as Stripe can accept input.
      // Confirm remains gated on Stripe actions and a verified total.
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
        if (!active()) return;
        if (event.value?.type) myControl.paymentMethod = event.value.type;
        latest.current.onComplete(event.complete === true);
      });
      payment.on('loaderror', () => fail(STARTUP_FALLBACK));
      payment.on('ready', () => {
        if (!active()) return;
        elementReady = true;
        setEntry(myControl);
        validateRef.current = async () => {
          if (!active()) return;
          const actions = myControl.actions;
          if (typeof actions?.validateElements === 'function') {
            try { return await actions.validateElements(); } catch { /* Fall back to focusing the securely hosted form. */ }
          }
          payment?.focus?.();
        };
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
          rememberPixelPaymentEmail(result.session.id, result.session.email || current.email);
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
    // Card initialization never waits for express wallets, even on Delivery.
    deadline = setTimeout(() => fail(STARTUP_FALLBACK), CARD_STARTUP_TIMEOUT_MS);
    open().catch(() => fail(STARTUP_FALLBACK));
    return () => {
      closed = true;
      clearTimeout(deadline);
      clearTimeout(cooldownTimer);
      request.abort();
      dispose();
      submitRef.current = null;
      validateRef.current = null;
    };
  }, [key, retry, submitRef, validateRef]);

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

  const visible = entry?.key === key && entry === control.current && !failed;
  return <div style={{ border: '1px solid #aaa', borderRadius: 6, padding: 13, background: '#fff', position: 'relative' }}>
    <div ref={mount} inert={visible ? undefined : ''} aria-hidden={!visible}
      style={visible ? { minHeight: 108 } : { minHeight: 108, opacity: 0, position: 'absolute', left: 13, right: 13, pointerEvents: 'none' }} />
    {!visible && (failed ? <>
      <p role="status" style={{ margin: failed.coolingDown ? 0 : '0 0 10px' }}>{failed.message}</p>
      {!failed.coolingDown && <button type="button" onClick={() => { onError(''); setRetry(n => n + 1); }} disabled={disabled}
        style={{ border: '1px solid #aaa', borderRadius: 6, background: '#fff', color: T.ink, padding: '8px 12px', font: 'inherit', cursor: disabled ? 'default' : 'pointer' }}>Try again</button>}
    </> : <p role="status" style={{ minHeight: 108, boxSizing: 'border-box', margin: 0 }}>Loading secure payment options…</p>)}
  </div>;
}
