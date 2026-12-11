import { isRecoveryCode } from '../lib/checkoutRecoveryCode';
import React from 'react';
import { loadStripe } from '../lib/stripeJs';
import { exposedExperiments } from '../lib/experiments';
import { paymentFetch } from '../lib/paymentFetch';
import { T } from '../lib/theme';
import { canConfirmWalletShipping, firstOrderStripeTotalMatches } from '../lib/stripeExpressCheckout';

export default function ExpressStripeCheckout({ amount, items, discountCode, freeShipping, firstOrderMistEmail, getContext, disabled, onBusy, onAvailable, onSettled }) {
  const [available, setAvailable] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [startup, setStartup] = React.useState('pending');
  const [error, setError] = React.useState('');
  const mount = React.useRef(null);
  const latest = React.useRef(null);
  const key = JSON.stringify([amount, items.map(i => [i.id, i.quantity, i.price]), discountCode, freeShipping, firstOrderMistEmail]);
  latest.current = { key, amount, items, discountCode, freeShipping, firstOrderMistEmail, getContext, disabled, onBusy, onAvailable, onSettled };

  React.useEffect(() => {
    const pk = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    const order = latest.current;
    setAvailable(false);
    setError('');
    order.onAvailable?.(false);
    if (!pk || process.env.NEXT_PUBLIC_STRIPE_EXPRESS_EARLY_ENABLED === 'false' ||
        !order.items.length || !Number.isFinite(order.amount) || order.amount <= 0) {
      setLoading(false);
      setStartup('unavailable');
      order.onSettled?.();
      return;
    }

    const controller = new AbortController();
    let closed = false;
    let confirming = false;
    let finished = false;
    let express;
    let measureTimer;
    let mountTimer;
    const current = () => !closed && latest.current.key === key;
    const active = () => current() && !finished;
    setLoading(true);
    setStartup('loading');

    const clearMountTimers = () => {
      clearTimeout(measureTimer);
      clearTimeout(mountTimer);
    };
    const dispose = () => {
      const old = express;
      express = undefined;
      old?.destroy();
    };
    const settled = (shown, reason = 'load-error') => {
      if (!active()) return;
      finished = true;
      clearTimeout(deadline);
      clearMountTimers();
      if (!shown) {
        controller.abort();
        dispose();
      }
      setAvailable(shown);
      setLoading(false);
      setStartup(shown ? 'ready' : reason);
      latest.current.onAvailable?.(shown);
      latest.current.onSettled?.();
    };
    const deadline = setTimeout(() => settled(false, 'startup-timeout'), 12500);

    function mountWallet(sdk, actionsReady, retried = false) {
      if (!active() || !mount.current) return;
      clearMountTimers();
      dispose();
      const element = sdk.createExpressCheckoutElement({ buttonHeight: 48, layout: { maxColumns: 3, maxRows: 2 } });
      express = element;
      const thisMount = () => active() && express === element;
      const recover = (reason) => {
        if (!thisMount() || confirming) return;
        // Reuse the same verified Session rather than submitting another request.
        if (retried) { settled(false, reason); return; }
        try { mountWallet(sdk, actionsReady, true); } catch { settled(false); }
      };
      element.on('ready', event => {
        if (!thisMount()) return;
        if (!Object.values(event.availablePaymentMethods || {}).some(value => value === true)) {
          settled(false, 'not-eligible');
          return;
        }
        // Stripe can announce eligibility before its mobile/async iframe
        // has expanded. Let it paint in a visible, in-flow host and wait
        // for the actual row instead of rejecting an initial 0-height frame.
        clearTimeout(mountTimer);
        const checkRow = (remaining = 18) => {
          if (!thisMount() || confirming) return;
          const frames = [...(mount.current?.querySelectorAll('iframe') || [])];
          const expressFrame = frames.find(frame => frame.title === 'Secure express checkout frame');
          const candidates = expressFrame ? [expressFrame] : frames;
          if (candidates.some(frame => frame.getBoundingClientRect().height >= 24)) {
            actionsReady.then(loaded => {
              if (thisMount() && loaded.type === 'success') settled(true);
            }).catch(() => settled(false, 'sdk-error'));
            return;
          }
          if (!remaining) { recover('invisible-frame'); return; }
          clearTimeout(measureTimer);
          measureTimer = setTimeout(() => checkRow(remaining - 1), 125);
        };
        checkRow();
      });
      element.on('loaderror', () => recover('frame-error'));
      element.on('confirm', async event => {
        if (!current() || express !== element || confirming || latest.current.disabled) {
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
          const loaded = await actionsReady;
          if (!current() || express !== element || loaded.type !== 'success') {
            event.paymentFailed?.({ reason: 'fail' });
            return;
          }
          const { actions } = loaded;
          const confirmedEmail = latest.current.firstOrderMistEmail;
          const walletEmail = event.billingDetails?.email?.trim().toLowerCase();
          if (confirmedEmail && walletEmail && walletEmail !== confirmedEmail) {
            throw new Error('Use the same email in your wallet and checkout to keep this first-order price, or pay by card.');
          }
          if ((confirmedEmail || isRecoveryCode(latest.current.discountCode)) && !await firstOrderStripeTotalMatches(actions, latest.current.amount)) {
            throw new Error('The wallet shows a different total. Return to delivery to review your bag before paying.');
          }
          if (!current() || express !== element) { event.paymentFailed?.({ reason: 'fail' }); return; }
          const result = await actions.confirm({ expressCheckoutConfirmEvent: event, ...(confirmedEmail ? { email: confirmedEmail } : {}) });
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
      mountTimer = setTimeout(() => recover('frame-timeout'), 5500);
      element.mount(mount.current);
    }

    async function initialize() {
      // Start both independent jobs now. Stripe.js may already be warm from the cart.
      const stripe = loadStripe().catch(err => {
        if (!active()) throw err;
        return loadStripe();
      });
      const session = paymentFetch('/api/stripe/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...order.getContext(), checkoutFlow: 'express', amount: order.amount, firstOrderMistEmail: order.firstOrderMistEmail,
          items: order.items, discountCode: order.discountCode, freeShipping: order.freeShipping,
          shippingProtection: 0, experiments: exposedExperiments(),
          experimentDevice: window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop',
        }),
      }).then(async response => {
        if (!response.ok) {
          if (response.status === 409 && order.firstOrderMistEmail) setError('The first-order price could not be confirmed. Review the email or remove the add-on.');
          throw new Error('Express checkout is unavailable.');
        }
        return (await response.json()).clientSecret;
      });
      const [Stripe, clientSecret] = await Promise.all([stripe, session]);
      if (!active()) return;
      if (!clientSecret) { settled(false, 'missing-session'); return; }
      const sdk = Stripe(pk).initCheckoutElementsSdk({ clientSecret });
      const actionsReady = sdk.loadActions();
      // Start the frame while Stripe prepares its confirmation actions.
      try {
        mountWallet(sdk, actionsReady);
      } finally {
        const loaded = await actionsReady;
        if (loaded.type !== 'success') settled(false, 'sdk-error');
      }
    }

    initialize().catch(err => settled(false, err?.message === 'Express checkout is unavailable.' ? 'session-error' : 'load-error'));
    return () => {
      closed = true;
      controller.abort();
      clearTimeout(deadline);
      clearMountTimers();
      dispose();
      if (confirming) order.onBusy?.(false);
    };
  }, [key]);

  // Keep the wallet host measurable while Stripe decides which buttons fit.
  // A short loading label leaves regular checkout usable without a refresh.
  return <div style={{ position: 'relative' }}><section aria-label="Express checkout" aria-hidden={!available && !loading} data-checkout-state={startup}
    style={available || loading ? { marginBottom: 20 } : { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0, pointerEvents: 'none' }}>
    <p style={{ fontSize: 12, color: T.soft, textAlign: 'center', margin: '0 0 10px' }}>Express checkout</p>
    <div style={{ position: 'relative', minHeight: 48 }}>
      {loading && <p role="status" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', margin: 0,
        pointerEvents: 'none', fontSize: 12, color: T.soft }}>Loading express options…</p>}
      <div ref={mount} aria-hidden={!available && !loading} style={{ position: 'relative', minHeight: 48 }} />
    </div>
    {error && <p role="alert" style={{ margin: '8px 0', color: '#a13d2b' }}>{error}</p>}
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, color: T.soft, fontSize: 12 }}>
      <span style={{ flex: 1, height: 1, background: T.line }} /><span>OR</span><span style={{ flex: 1, height: 1, background: T.line }} />
    </div>
  </section></div>;
}
