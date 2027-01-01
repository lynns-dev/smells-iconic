import { rememberPixelPaymentEmail } from '../lib/fbPixel';
import { isRecoveryCode } from '../lib/checkoutRecoveryCode';
import React from 'react';
import { loadStripe } from '../lib/stripeJs';
import { exposedExperiments } from '../lib/experiments';
import { paymentFetch } from '../lib/paymentFetch';
import { T } from '../lib/theme';
import { canConfirmWalletShipping, firstOrderStripeTotalMatches } from '../lib/stripeExpressCheckout';

export default function ExpressStripeCheckout({ amount, items, discountCode, freeShipping, firstOrderMistEmail, getContext, disabled, preparing = false, onBusy, onAvailable, onSettled }) {
  const [display, setDisplay] = React.useState(null);
  const [error, setError] = React.useState('');
  const mount = React.useRef(null);
  const latest = React.useRef(null);
  const key = JSON.stringify([amount, items.map(i => [i.id, i.quantity, i.price]), discountCode, freeShipping, firstOrderMistEmail]);
  const runKey = (preparing ? 'preparing:' : 'priced:') + key;
  const enabled = Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY && process.env.NEXT_PUBLIC_STRIPE_EXPRESS_EARLY_ENABLED !== 'false' &&
    items.length && Number.isFinite(amount) && amount > 0);
  const startup = !enabled ? 'unavailable' : display?.runKey === runKey ? display.startup : 'loading';
  const available = startup === 'ready';
  const loading = startup === 'loading';
  latest.current = { runKey, amount, items, discountCode, freeShipping, firstOrderMistEmail, getContext, disabled, onBusy, onAvailable, onSettled };

  React.useEffect(() => {
    const pk = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    const order = latest.current;
    setError('');
    order.onAvailable?.(false);
    if (!enabled) {
      setDisplay({ runKey, startup: 'unavailable' });
      order.onSettled?.();
      return;
    }
    setDisplay({ runKey, startup: 'loading' });
    // Warm the shared SDK while the promo is checked, but never create a
    // Stripe session until we know the same final price the shopper sees.
    if (preparing) {
      loadStripe().catch(() => {}); // initialize retries a failed warmup.
      return;
    }

    const controller = new AbortController();
    let closed = false;
    let confirming = false;
    let finished = false;
    let express;
    let measureTimer;
    let eligibilityTimer;
    let noMethodsSeen = false;
    const current = () => !closed && latest.current.runKey === runKey;
    const active = () => current() && !finished;

    const clearMountTimers = () => {
      clearTimeout(measureTimer);
      clearTimeout(eligibilityTimer);
      eligibilityTimer = undefined;
    };
    const dispose = () => {
      const old = express;
      express = undefined;
      // Stripe may already have detached this iframe. Cleanup must never
      // interrupt the fallback to card payment or escape the router cleanup.
      try { old?.destroy(); } catch { /* Already disposed by the SDK. */ }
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
      setDisplay({ runKey, startup: shown ? 'ready' : reason });
      if (shown) window.performance?.mark?.('si-express-wallets-visible');
      latest.current.onAvailable?.(shown);
      latest.current.onSettled?.();
    };
    const deadline = setTimeout(() => settled(false, noMethodsSeen ? 'not-eligible' : 'startup-timeout'), 12500);

    function mountWallet(sdk, actionsReady, retried = false) {
      if (!active() || !mount.current) return;
      clearMountTimers();
      dispose();
      noMethodsSeen = false;
      const element = sdk.createExpressCheckoutElement({ buttonHeight: 48, layout: { maxColumns: 3, maxRows: 2 }, paymentMethods: { link: 'never' } });
      express = element;
      const thisMount = () => active() && express === element;
      const recover = (reason) => {
        if (!thisMount() || confirming) return;
        // Reuse the same verified Session rather than submitting another request.
        if (retried) { settled(false, reason); return; }
        try { mountWallet(sdk, actionsReady, true); } catch { settled(false); }
      };
      let findingPaint = false;
      const showWhenPainted = () => {
        if (!thisMount() || findingPaint) return;
        findingPaint = true;
        noMethodsSeen = false;
        clearMountTimers();
        const checkRow = () => {
          if (!thisMount()) return;
          const frames = [...(mount.current?.querySelectorAll('iframe') || [])];
          const expressFrame = frames.find(frame => frame.title === 'Secure express checkout frame');
          const candidates = expressFrame ? [expressFrame] : frames;
          if (candidates.some(frame => frame.getBoundingClientRect().height >= 24)) {
            actionsReady.then(loaded => {
              if (thisMount() && loaded.type === 'success') settled(true);
            }).catch(() => { if (thisMount()) settled(false, 'sdk-error'); });
            return;
          }
          // A slow iframe isn't a failed iframe. Keep it mounted rather than
          // starting it over as the payment providers start drawing buttons.
          measureTimer = setTimeout(checkRow, 60);
        };
        checkRow();
      };
      element.on('ready', event => {
        if (!thisMount()) return;
        if (Object.values(event.availablePaymentMethods || {}).some(value => value === true)) {
          showWhenPainted();
        } else if (!findingPaint && !eligibilityTimer) {
          noMethodsSeen = true;
          // Quietly collapse the empty row, but keep the measurable Stripe
          // frame and listen until the startup deadline. Some methods arrive
          // in a later eligibility event instead of the initial ready event.
          eligibilityTimer = setTimeout(() => {
            if (thisMount()) setDisplay({ runKey, startup: 'checking-eligibility' });
          }, 750);
        }
      });
      element.on('availablepaymentmethodschange', event => {
        if (thisMount() && Object.values(event.paymentMethods || {}).some(method => method?.available === true)) showWhenPainted();
      });
      element.on('loaderror', () => recover('frame-error'));
      element.on('confirm', async event => {
        if (!current() || !finished || express !== element || confirming || latest.current.disabled || preparing) {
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
          rememberPixelPaymentEmail(result.session.id, result.session.email || confirmedEmail || walletEmail);
          window.location.assign(`/stripe-return?session_id=${encodeURIComponent(result.session.id)}`);
        } catch (err) {
          event.paymentFailed?.({ reason: 'fail' });
          if (!closed) setError(err.message || 'Express payment did not complete. Please try again or pay by card.');
        } finally {
          confirming = false;
          if (!closed) latest.current.onBusy?.(false);
        }
      });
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
        headers: { 'Content-Type': 'application/json', 'X-Stripe-Migration-Client': '1' },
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
        return response.json();
      });
      const [Stripe, { clientSecret, publishableKey }] = await Promise.all([stripe, session]);
      if (!active()) return;
      if (!clientSecret) { settled(false, 'missing-session'); return; }
      const sdk = Stripe(publishableKey || pk).initCheckoutElementsSdk({ clientSecret });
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
  }, [runKey, enabled, preparing]);

  // Keep the real Stripe mount measurable underneath the gray placeholders.
  // The loading cue does not intercept the address or card flow below.
  const visible = available || loading;
  const pendingPosition = { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0, pointerEvents: 'none' };
  return <div style={{ position: 'relative' }}><section aria-label="Express checkout" aria-hidden={!visible}
    aria-busy={loading || undefined} data-checkout-state={startup}
    style={visible ? { marginBottom: 24 } : pendingPosition}>
    <p style={{ fontFamily: T.sans, fontSize: 18, fontWeight: 700, lineHeight: '24px', color: T.ink, textAlign: 'center', margin: '0 0 12px' }}>
      {loading ? <span role="status">Loading express checkout…</span> : 'Express checkout'}
    </p>
    <div style={{ position: 'relative' }}>
      {loading && <div className="express-skeleton" aria-hidden="true"><span /><span /></div>}
      <div ref={mount} aria-hidden={!available} inert={!available ? '' : undefined}
        style={available ? { minHeight: 56 } : { ...pendingPosition, minHeight: 56 }} />
    </div>
    {error && <p role="alert" style={{ margin: '8px 0', color: '#a13d2b' }}>{error}</p>}
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16, color: T.soft, fontSize: 12 }}>
      <span style={{ flex: 1, height: 1, background: T.line }} /><span>OR</span><span style={{ flex: 1, height: 1, background: T.line }} />
    </div>
    <style jsx>{`
      .express-skeleton {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: center;
        gap: 8px;
        height: 56px;
      }
      .express-skeleton span {
        height: 48px;
        border-radius: 6px;
        background: #dedede;
        animation: si-express-pulse 1.5s ease-in-out infinite alternate;
      }
      @keyframes si-express-pulse {
        from { opacity: 0.58; }
        to { opacity: 1; }
      }
      @media (prefers-reduced-motion: reduce) {
        .express-skeleton span { animation: none; }
      }
    `}</style>
  </section></div>;
}
