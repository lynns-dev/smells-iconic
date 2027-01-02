import { isRecoveryCode } from '../lib/checkoutRecoveryCode';
import OnePageCheckout from '../components/OnePageCheckout';
import CheckoutPayReview from '../components/CheckoutPayReview';
import { isPuertoRicoAddress, puertoRicoShippingAddressError } from '../lib/puertoRicoShipping';
import { setCheckoutStep } from '../lib/checkoutStage';
import StripeCheckoutButton from '../components/StripeCheckoutButton';
import { ADDON_ID, ADDON_PRICE, MIST_TEST_ON, checkoutEmail, hasMistOffer } from '../lib/firstOrderMist';
import { exposedExperiments } from '../lib/experiments';
import { couponSavingsCents, discountableCents } from '../lib/bodySprayPolicy';
import DeferredStripePayment from '../components/DeferredStripePayment';
import ExpressStripeCheckout from '../components/ExpressStripeCheckout';
import { CHECKOUT_WINNER } from '../lib/checkoutExperimentConfig';
import CheckoutDiscount from '../components/CheckoutDiscount';
import { paymentFetch } from '../lib/paymentFetch';
import ShopPayWallet from '../components/ShopPayWallet';
import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ProductVisual from '../components/ProductVisual';
import PopularBadge from '../components/PopularBadge';
import AddressFields from '../components/AddressFields';
import { SMS_CONSENT_TEXT } from '../lib/sms/consent';
import PayPalButton from '../components/PayPalButton';
import { shippingFor } from '../lib/shipping';
import { checkoutDeliveryEstimate } from '../lib/deliveryEstimate.mjs';
import { thumbImages } from '../lib/products';
import {
  createSquareCard, tokenizeSquareCard,
  createApplePayButton, createGooglePayButton, tokenizeWallet,
} from '../lib/squareClient';
import { useCart } from '../lib/useCart';
import { useAllReviews } from '../lib/useReviews';
import { tokenizeCard } from '../lib/qbPayments';
import { fbTrack, generateEventId, refreshPixelIdentity, invalidatePixelIdentity, currentPixelEmail } from '../lib/fbPixel';
import { adsConsentId, syncAdsPreference } from '../lib/adsPreference';
import { firstTimeToday, cartSignature } from '../lib/funnelTracking';
import { rememberIdentity } from '../lib/identity';
import { getStoredAttribution } from '../lib/attribution';
import { getSessionId, getVisitorId } from '../lib/session';
import { loadCheckoutProgress, saveCheckoutProgress, clearCheckoutProgress } from '../lib/checkoutProgress';
import { T, S } from '../lib/theme';
import { trackCart } from '../lib/cartTracking';

// Stripe checkout keeps express pay visible before either manual step.
// Card buyers enter contact/delivery, then payment. Both layouts use the same
// Stripe Elements, totals, shipping rules, order summary, and fulfillment.
const STRIPE_ONLY = process.env.NEXT_PUBLIC_STRIPE_CHECKOUT_ENABLED === 'true';
const SQUARE_ENABLED = Boolean(process.env.NEXT_PUBLIC_SQUARE_APPLICATION_ID && process.env.NEXT_PUBLIC_SQUARE_LOCATION_ID);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const EMPTY_ADDRESS = { name: '', address: '', apt: '', city: '', state: '', zip: '', phone: '' };

function addressComplete(a) {
  return Boolean(a?.address?.trim() && a?.city?.trim() && a?.state && a?.zip?.trim());
}

function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' ') };
}

function detectCardBrand(digits) {
  if (/^4/.test(digits)) return 'Visa';
  if (/^5[1-5]/.test(digits) || /^2(2[2-9]\d|[3-6]\d{2}|7[01]\d|720)/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  if (/^6(?:011|5)/.test(digits)) return 'Discover';
  return 'Card';
}

function formatCardNumber(digits) {
  if (/^3[47]/.test(digits)) return [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10, 15)].filter(Boolean).join(' ');
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function LockIcon(props) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <rect x="5" y="11" width="14" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 11V7a4 4 0 1 1 8 0v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ShipIcon(props) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M3 7l9-4 9 4-9 4-9-4Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3 7v10l9 4 9-4V7M12 11v10" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function ReturnIcon(props) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M4 12a8 8 0 1 1 2.34 5.66" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M4 8v4h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LeafIcon(props) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M5 19c9 0 14-5 14-14-9 0-14 5-14 14Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M5 19c0-6 3-9 9-11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon(props) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M4 12.5l5.5 5.5L20 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// The items in the order — thumbnail, name, size, price, the popular badge
// and a quantity adjuster. Shown at the top of the page on mobile and in the
// desktop sidebar. − stops at 1 so the page can't be emptied by accident
// (an empty cart sends the shopper back to /shop).
function OrderItemList({ cart, setQty }) {
  return (
    <div>
      {cart.map((item) => (
        <div key={item.id} style={summaryItem}>
          <div style={summaryImgWrap}>
            <ProductVisual id={item.id} images={thumbImages(item)} alt={item.name} width={48} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14 }}>{item.name}</div>
            <div style={{ fontSize: 12, color: T.soft, marginTop: 2 }}>{item.size}</div>
            <PopularBadge />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
              <button
                type="button"
                aria-label={`Decrease ${item.name} quantity`}
                disabled={item.quantity <= 1}
                onClick={() => setQty(item.id, item.quantity - 1)}
                style={{ ...qtyBtn, ...(item.quantity <= 1 ? { opacity: 0.4, cursor: 'default' } : {}) }}
              >−</button>
              <span style={{ fontSize: 13, minWidth: 12, textAlign: 'center' }}>{item.quantity}</span>
              <button
                type="button"
                aria-label={`Increase ${item.name} quantity`}
                onClick={() => setQty(item.id, item.quantity + 1)}
                style={qtyBtn}
              >+</button>
            </div>
          </div>
          <div style={{ fontSize: 14, alignSelf: 'flex-start' }}>${(item.price * item.quantity).toFixed(2)}</div>
        </div>
      ))}
    </div>
  );
}

// Totals lead; optional discount entry follows them when this panel owns it.
function OrderSummaryPanel({
  cart, setQty, subtotal, discountTotal, codeDiscountAmount, appliedDiscount, shippingCost, addressEntered,
  grandTotal, shippingEstimate, discountCode, setDiscountCode, discountMessage, setDiscountMessage,
  clearDiscount, handleApplyDiscount, canApplyDiscount, checkingDiscount, discountDisabled, announceDiscount, showDiscount = true,
}) {
  return (
    <div style={reviewCard}>
      <OrderItemList cart={cart} setQty={setQty} />

      <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${T.line}` }}>
        <Totals
          subtotal={subtotal} discountTotal={discountTotal} codeDiscountAmount={codeDiscountAmount}
          appliedDiscount={appliedDiscount} shippingCost={shippingCost} addressEntered={addressEntered} grandTotal={grandTotal} shippingEstimate={shippingEstimate}
        />
      </div>
      {showDiscount && <CheckoutDiscount
        discountCode={discountCode} setDiscountCode={setDiscountCode} discountMessage={discountMessage}
        setDiscountMessage={setDiscountMessage} appliedDiscount={appliedDiscount} clearDiscount={clearDiscount}
        handleApplyDiscount={handleApplyDiscount} canApplyDiscount={canApplyDiscount}
        checkingDiscount={checkingDiscount} discountDisabled={discountDisabled} announceDiscount={announceDiscount} />}
    </div>
  );
}


function ShippingMethod({ puertoRico, estimate, shippingCost, className, style }) {
  return (
    <div className={className} style={style} data-testid="checkout-shipping-method">
      <div style={{ minWidth: 0 }}>
        <span>{puertoRico ? 'Standard shipping to Puerto Rico' : 'Standard shipping'}</span>
        <p aria-live="polite" data-testid="checkout-delivery-estimate" style={{ color: T.soft, fontSize: 13, lineHeight: 1.45, margin: '4px 0 0' }}>
          {estimate ? `Estimated delivery to ${estimate.destination}: ${estimate.short}.` : 'Enter your ZIP code for a delivery estimate.'}
        </p>
        {estimate?.offshore && <p style={{ color: T.soft, fontSize: 12, lineHeight: 1.45, margin: '4px 0 0' }}>
          Delivery can take longer. Mainland delivery estimates and holiday deadlines do not apply.
        </p>}
      </div>
      <strong style={{ flexShrink: 0 }}>{shippingCost === 0 ? 'Free' : `$${shippingCost.toFixed(2)}`}</strong>
    </div>
  );
}

function Totals({ subtotal, discountTotal, codeDiscountAmount, appliedDiscount, shippingCost, addressEntered, grandTotal, shippingEstimate, big }) {
  return (
    <>
      <div style={summaryRow}>
        <span style={{ color: T.soft }}>Subtotal</span>
        <span>${subtotal.toFixed(2)}</span>
      </div>
      {discountTotal > 0 && (
        <div style={summaryRow}>
          <span style={{ color: T.soft }}>Discount</span>
          <span>−${discountTotal.toFixed(2)}</span>
        </div>
      )}
      {codeDiscountAmount > 0 && (
        <div style={summaryRow}>
          <span style={{ color: T.soft }}>
            {`Promo (${appliedDiscount?.code || 'discount'})`}
          </span>
          <span>−${codeDiscountAmount.toFixed(2)}</span>
        </div>
      )}
      <div style={summaryRow}>
        <span style={{ color: T.soft }}>
          Shipping
          {shippingEstimate && <small style={{ display: 'block', fontSize: 12, marginTop: 4 }} aria-live="polite" data-testid="checkout-delivery-estimate">
            Estimated delivery to {shippingEstimate.destination}: {shippingEstimate.short}.
          </small>}
          {shippingEstimate?.offshore && <small style={{ display: 'block', fontSize: 12, marginTop: 4 }}>
            Mainland delivery estimates and holiday deadlines do not apply.
          </small>}
        </span>
        <span style={{ flexShrink: 0 }}>{shippingCost === 0 ? 'Free' : `$${shippingCost.toFixed(2)}`}</span>
      </div>
      <div style={{ ...summaryRow, borderTop: `1px solid ${T.line}`, paddingTop: big ? 16 : 12, marginTop: big ? 6 : 4 }}>
        <span style={{ fontFamily: T.sans, fontSize: big ? 18 : 17, fontWeight: big ? 400 : 700 }}>Total</span>
        <span style={{ fontFamily: T.sans, fontSize: 20, fontWeight: big ? 400 : 700 }}>${grandTotal.toFixed(2)}</span>
      </div>
    </>
  );
}

function ReviewCard({ r }) {
  return (
    <div style={featuredReviewCard}>
      <div style={{ color: T.ink, fontSize: 13, letterSpacing: '0.05em' }}>
        {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}
      </div>
      <p style={{ fontSize: 13, color: T.ink, lineHeight: 1.6, margin: '8px 0 0' }}>&ldquo;{r.text}&rdquo;</p>
      <div style={{ fontSize: 12, color: T.soft, marginTop: 8 }}>{r.author}</div>
    </div>
  );
}

// Desktop sidebar — both reviews at once.
function FeaturedReviews({ reviews }) {
  if (reviews.length === 0) return null;
  return (
    <div style={featuredReviewsWrap}>
      <p style={{ ...stepTitle, marginBottom: 8 }}>What customers are saying</p>
      {reviews.map((r) => <ReviewCard key={r.id || r.author} r={r} />)}
    </div>
  );
}

// Mobile — one review at a time under the step's button.
function ReviewsCarousel({ reviews }) {
  const [index, setIndex] = React.useState(0);
  React.useEffect(() => {
    if (reviews.length < 2) return undefined;
    const id = setInterval(() => setIndex((i) => (i + 1) % reviews.length), 5000);
    return () => clearInterval(id);
  }, [reviews.length]);
  if (reviews.length === 0) return null;
  const r = reviews[index % reviews.length];
  return (
    <div>
      <p style={{ ...stepTitle, marginBottom: 8, textAlign: 'center' }}>What customers are saying</p>
      <ReviewCard r={r} />
      {reviews.length > 1 && (
        <div style={carouselDots}>
          {reviews.map((rev, i) => (
            <span key={rev.id || rev.author} style={{ ...carouselDot, background: i === index ? T.ink : T.line }} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function CheckoutPage() {
  const router = useRouter();
  const { cart, total, hydrated, clear, remove, setQty, appliedDiscount, applyDiscount, clearDiscount: clearCartDiscount, clearAutomaticDiscount, canApplyDiscount, codeDiscountAmount, discountedTotal, checkoutDiscountCode } = useCart();

  const [checkoutVariant, setCheckoutVariant] = React.useState(CHECKOUT_WINNER || null);
  const singlePage = checkoutVariant === 'single_page';
  React.useEffect(() => {
    if (CHECKOUT_WINNER || !hydrated || !cart.length) return;
    let active = true;
    // Decide locally with the same salted SHA-256 bucket as the server.
    // A slow enrollment response must never put a treatment visitor in control.
    (async () => {
      const visitorId = getVisitorId();
      const sessionId = getSessionId();
      let assigned = 'control';
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        if (!visitorId || !sessionId) throw new Error('Storage unavailable');
        const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(`checkout_single_page_v1:${visitorId}`)));
        assigned = digest[0] < 128 ? 'control' : 'single_page';
        const response = await fetch('/api/track/checkout-experiment', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visitorId, sessionId }), signal: controller.signal,
        });
        const data = await response.json();
        if (active) setCheckoutVariant(response.ok ? data.variant : assigned);
      } catch {
        // Preserve the assigned layout if the server enrolled this session
        // but its response was lost. Checkout stays usable during outages.
        if (active) setCheckoutVariant(assigned);
      } finally { clearTimeout(timeout); }
    })();
    return () => { active = false; };
  }, [hydrated, cart.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Restored once at mount so a refresh mid-checkout resumes on the same
  // step with the form filled in (lib/checkoutProgress.js).
  const [savedProgress] = React.useState(loadCheckoutProgress);

  const [email, setEmail] = React.useState(savedProgress?.email ?? '');
  const [mistOffer, setMistOffer] = React.useState(null);
  const [skipMistOffer, setSkipMistOffer] = React.useState(false);
  const requestedMist = STRIPE_ONLY && hasMistOffer(cart) && !skipMistOffer;
  const emailForMist = requestedMist ? checkoutEmail(email) : '';
  const mistItemsSignature = requestedMist ? JSON.stringify(cart.map(({ id, quantity, firstOrderMist }) => ({ id, quantity, firstOrderMist }))) : '';
  const mistCheck = requestedMist && mistOffer?.email === emailForMist && mistOffer.cart === mistItemsSignature ? mistOffer.status : '';
  const confirmedMist = mistCheck === 'applies';
  const checkingMist = requestedMist && !mistCheck;
  React.useEffect(() => {
    if (!emailForMist || !mistItemsSignature) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/first-order-mist', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ email: emailForMist, items: JSON.parse(mistItemsSignature), experiments: exposedExperiments() }),
        });
        if (!response.ok) throw new Error('Offer unavailable');
        const { applies } = await response.json();
        if (!controller.signal.aborted) setMistOffer({ email: emailForMist, cart: mistItemsSignature, status: applies ? 'applies' : 'unavailable' });
      } catch {
        if (!controller.signal.aborted) setMistOffer({ email: emailForMist, cart: mistItemsSignature, status: 'retry' });
      }
    }, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [emailForMist, mistItemsSignature]);
  const [newsletter, setNewsletter] = React.useState(savedProgress?.newsletter === true && savedProgress?.explicitEmailOptIn === true);
  const [explicitEmailOptIn, setExplicitEmailOptIn] = React.useState(savedProgress?.explicitEmailOptIn === true);
  const changeNewsletter = e => { setNewsletter(e.target.checked); setExplicitEmailOptIn(e.target.checked); };
  // Text opt-in: unticked by default — SMS marketing needs a clear yes.
  const [smsOptIn, setSmsOptIn] = React.useState(false);
  const [sameBilling, setSameBilling] = React.useState(true);
  const [expressTarget, setExpressTarget] = React.useState(null);
  const [billing, setBilling] = React.useState(EMPTY_ADDRESS);
  const [shipping, setShipping] = React.useState(savedProgress?.shipping ?? EMPTY_ADDRESS);
  const [step, setStep] = React.useState(() => {
    const savedShipping = savedProgress?.shipping;
    const valid = addressComplete(savedShipping) && (STRIPE_ONLY
      ? EMAIL_RE.test(String(savedProgress?.email || '').trim()) && Boolean(savedShipping?.name?.trim()) && !puertoRicoShippingAddressError(savedShipping)
      : Boolean(savedProgress?.email));
    return savedProgress?.step === 2 && valid ? 2 : 1;
  });
  const paymentVisible = singlePage || step === 2;
  React.useEffect(() => {
    setCheckoutStep(singlePage ? null : step);
    return () => setCheckoutStep(null);
  }, [singlePage, step]);
  const [card, setCard] = React.useState({ number: '', expiry: '', cvc: '' });

  // Square card (Step 2) and Step 2's Apple Pay / Google Pay, which reuse
  // the address from Step 1.
  const squareCardRef = React.useRef(null);
  const [squareReady, setSquareReady] = React.useState(false);
  const [squareError, setSquareError] = React.useState('');
  const appleMethodRef = React.useRef(null);
  const googleMethodRef = React.useRef(null);
  const [appleAvailable, setAppleAvailable] = React.useState(false);
  const [googleAvailable, setGoogleAvailable] = React.useState(false);

  const [discountCode, setDiscountCode] = React.useState('');
  const [discountMessage, setDiscountMessage] = React.useState('');
  const [checkingDiscount, setCheckingDiscount] = React.useState(false);
  const discountRequest = React.useRef(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [stripeReady, setStripeReady] = React.useState(false);
  const [paymentComplete, setPaymentComplete] = React.useState(false);
  const [stripeStartupError, setStripeStartupError] = React.useState(false);
  const [payHelp, setPayHelp] = React.useState(null);
  const validatePaymentRef = React.useRef(null);
  const stripeSubmitRef = React.useRef(null);
  const [error, setError] = React.useState('');
  // Clear any legacy automatic coupon without touching a shopper-entered code.
  const skipAutomaticCoupon = Boolean(appliedDiscount?.automatic);
  React.useEffect(() => {
    if (skipAutomaticCoupon) clearAutomaticDiscount();
  }, [skipAutomaticCoupon, clearAutomaticDiscount]);

  const editDiscountCode = setDiscountCode;
  const clearDiscount = React.useCallback(() => {
    clearCartDiscount();
    setError(current => /discount|promo.*code/i.test(current) ? '' : current);
  }, [clearCartDiscount]);
  React.useEffect(() => {
    if (/discount|promo.*code/i.test(error)) setDiscountMessage(error);
  }, [error]);
  const errorRef = React.useRef(null);
  const formTopRef = React.useRef(null);
  const stripeStepHeadingRef = React.useRef(null);

  // Real, approved 5-star reviews with text — none shown if there aren't any.
  const allReviews = useAllReviews();
  const featuredReviews = React.useMemo(() => Object.values(allReviews || {})
    .flatMap((p) => p?.reviews || [])
    .filter((r) => r.rating === 5 && r.text && r.text.length <= 160)
    .slice(0, 2)
    .map((r) => ({ ...r, author: r.author ? `${r.author}, Verified Buyer` : 'Verified Buyer' })), [allReviews]);

  React.useEffect(() => {
    saveCheckoutProgress({ step, email, newsletter, shipping, explicitEmailOptIn });
  }, [step, email, newsletter, shipping, explicitEmailOptIn]);

  React.useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [error]);

  // Every step change scrolls back to the top of the form (not on first load).
  const mountedRef = React.useRef(false);
  React.useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (STRIPE_ONLY) stripeStepHeadingRef.current?.focus({ preventScroll: true });
    formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [step]);

  React.useEffect(() => {
    if (hydrated && cart.length === 0) router.replace('/shop');
  }, [hydrated, cart.length, router]);

  // Cart drop-off report (lib/cartFunnel.js): reaching checkout, and
  // reaching the payment step.
  React.useEffect(() => {
    if (hydrated && cart.length > 0) trackCart('checkout_view');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  React.useEffect(() => {
    if (hydrated && checkoutVariant && paymentVisible) trackCart('payment_step');
  }, [hydrated, checkoutVariant, paymentVisible]);

  // Bounced back here after a declined or abandoned redirect payment —
  // the cart was never cleared for that path.
  React.useEffect(() => {
    if (!router.isReady || !router.query.payment_error) return;
    setError('That payment didn’t go through — please try again or use a different method.');
    trackCart('pay_failed', { method: 'Redirect', message: 'Declined or cancelled at the payment provider' });
    router.replace('/checkout', undefined, { shallow: true });
  }, [router.isReady, router.query.payment_error, router]);

  React.useEffect(() => {
    if (!hydrated || cart.length === 0) return;
    // Once per distinct cart per device per day (lib/funnelTracking.js).
    if (!firstTimeToday(`checkout_start:cart:${cartSignature(cart)}`)) return;
    const eventId = generateEventId();
    fbTrack('InitiateCheckout', {
      content_ids: cart.map((i) => i.id),
      contents: cart.map((i) => ({ id: i.id, quantity: i.quantity })),
      value: total,
      currency: 'USD',
      num_items: cart.reduce((s, i) => s + i.quantity, 0),
    }, eventId);
    fetch('/api/track/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'checkout_start',
        eventId,
        value: total,
        contentIds: cart.map((i) => i.id),
        contents: cart.map((i) => ({ id: i.id, quantity: i.quantity })),
        url: window.location.href,
        sessionId: getSessionId(),
        visitorId: getVisitorId(),
        adsConsentId: adsConsentId(),
        ...(currentPixelEmail() ? { email: currentPixelEmail() } : {}),
      }),
      keepalive: true,
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  const addressEntered = addressComplete(shipping);
  const puertoRico = isPuertoRicoAddress(shipping);
  const shippingAddressError = puertoRicoShippingAddressError(shipping);
  const deliveryEstimate = shippingAddressError ? null : checkoutDeliveryEstimate(shipping);
  const arrivalEligible = Boolean(addressEntered && deliveryEstimate && !deliveryEstimate.offshore
    && cart.length && cart.every(item => !item.archived && !item.preorder && !item.backorder && !item.soldOut));
  const shippingDisplayEstimate = arrivalEligible
    ? { ...deliveryEstimate, short: '4–7 days from processing' }
    : deliveryEstimate;
  const stripeDetailsReady = !shippingAddressError && addressEntered && EMAIL_RE.test(email.trim()) && Boolean(shipping.name.trim());
  // Use the same pre-discount subtotal as the server quote.
  const pricedCart = confirmedMist ? cart.map(item => item.id === ADDON_ID
    ? { ...item, price: ADDON_PRICE, originalPrice: item.price } : item) : cart;
  const checkoutTotal = confirmedMist ? pricedCart.reduce((sum, item) => sum + item.price * item.quantity, 0) : total;
  const checkoutCodeSavings = confirmedMist ? couponSavingsCents(appliedDiscount, discountableCents(pricedCart)) / 100 : codeDiscountAmount;
  const shippingCost = shippingFor(checkoutTotal);
  const grandTotal = (confirmedMist ? checkoutTotal - checkoutCodeSavings : discountedTotal) + shippingCost;
  const subtotal = pricedCart.reduce((sum, item) => sum + (item.originalPrice ?? item.price) * item.quantity, 0);
  const discountTotal = subtotal - checkoutTotal;

  // Wallet handlers can fire long after the render that made them —
  // they read the current form through this ref.
  const latestRef = React.useRef({});
  latestRef.current = { email, shipping, cart, grandTotal };

  // Square's card form mounts into #square-card-container, which only
  // exists on Step 2 — remounted fresh each time Step 2 is entered.
  React.useEffect(() => {
    if (STRIPE_ONLY || !SQUARE_ENABLED || !paymentVisible || !hydrated || cart.length === 0) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const sqCard = await createSquareCard('square-card-container');
        if (cancelled) { await sqCard.destroy(); return; }
        squareCardRef.current = sqCard;
        setSquareReady(true);
      } catch (err) {
        console.error('Square card setup failed:', err);
        if (!cancelled) setSquareError('Payment form failed to load — please refresh and try again.');
      }
    })();
    return () => {
      cancelled = true;
      squareCardRef.current?.destroy?.().catch(() => {});
      squareCardRef.current = null;
      setSquareReady(false);
    };
  }, [paymentVisible, hydrated, cart.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step 2 Apple Pay / Google Pay — recreated when the total changes so the
  // wallet sheet always shows the amount actually charged.
  React.useEffect(() => {
    if (STRIPE_ONLY || !squareReady) return undefined;
    let cancelled = false;
    const cleanups = [];
    (async () => {
      const amount = latestRef.current.grandTotal;
      const apple = await createApplePayButton(amount);
      if (!cancelled) {
        appleMethodRef.current = apple;
        setAppleAvailable(Boolean(apple));
      }
      const google = await createGooglePayButton(amount, 'google-pay-button');
      if (cancelled) {
        google?.destroy?.().catch(() => {});
      } else if (google) {
        googleMethodRef.current = google;
        setGoogleAvailable(true);
        const btn = document.getElementById('google-pay-button');
        const onClick = (event) => { event.preventDefault(); handleWalletPay(googleMethodRef, 'Google Pay'); };
        btn?.addEventListener('click', onClick);
        cleanups.push(() => btn?.removeEventListener('click', onClick));
      }
    })();
    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
      googleMethodRef.current?.destroy?.().catch(() => {});
      appleMethodRef.current = null;
      googleMethodRef.current = null;
      setAppleAvailable(false);
      setGoogleAvailable(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [squareReady, grandTotal]);

  // Saves the shopper's contact to the store's list (admin → Subscribers)
  // so an abandoned checkout can still be followed up. Listens three ways,
  // since leaving a field misses autofill and shoppers who jump straight to
  // a wallet: on leaving a field, a moment after typing stops, and when the
  // tab is hidden or closed. Only sent when something changed, except
  // `force` saves: on leaving and every couple of minutes while the page is
  // open, which keep lastCheckoutAt at "last seen on checkout" so the
  // abandoned-checkout email (lib/abandonedCheckout.js) goes out ~10 minutes
  // after they actually leave, not 10 minutes after their last keystroke.
  const lastSavedContactRef = React.useRef('');
  const contactRef = React.useRef({});
  // Saved bags can still carry a marker from a disabled first-order test.
  contactRef.current = { email, shipping, newsletter, smsOptIn, cart, explicitEmailOptIn, checkoutRecoveryConflictingOffer: requestedMist || (codeDiscountAmount > 0 && !appliedDiscount?.automatic) || cart.some(i => i.upsell || (MIST_TEST_ON && i.firstOrderMist)) };
  const saveContact = React.useCallback((force = false) => {
    const { email, shipping, newsletter, smsOptIn, cart, explicitEmailOptIn, checkoutRecoveryConflictingOffer } = contactRef.current;
    const cleanEmail = email.trim();
    const emailOk = cleanEmail.length <= 200 && EMAIL_RE.test(cleanEmail);
    const phoneOk = String(shipping.phone || '').replace(/\D/g, '').length >= 10;
    if (!emailOk && !phoneOk) return;
    const name = String(shipping.name || '').trim();
    const sig = JSON.stringify([emailOk ? cleanEmail.toLowerCase() : '', shipping.phone, name, shipping.city, shipping.state, newsletter, smsOptIn, explicitEmailOptIn, checkoutRecoveryConflictingOffer, cartSignature(cart)]);
    if (sig === lastSavedContactRef.current && !force) return;
    lastSavedContactRef.current = sig;
    rememberIdentity({ email: emailOk ? cleanEmail : '', phone: shipping.phone });
    fetch('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: emailOk ? cleanEmail : '', phone: shipping.phone, name, consent: newsletter && explicitEmailOptIn, smsConsent: smsOptIn && phoneOk, source: 'checkout', journeyId: getVisitorId(),
        address: { city: shipping.city, state: shipping.state },
        checkoutRecoveryPermission: explicitEmailOptIn,
        checkoutRecoveryConflictingOffer,
        cart: cart.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, price: i.price })),
      }),
      keepalive: true,
    }).then(async r=>{if(!r.ok||!(await r.json())?.ok)throw Error('Contact save not confirmed');}).catch(()=>{if(lastSavedContactRef.current===sig)lastSavedContactRef.current='';});
  }, []);

  const handleIdentityBlur = () => {
    const provided=email.trim();
    if(provided.length<=200&&EMAIL_RE.test(provided)){if(!refreshPixelIdentity(provided))void syncAdsPreference().then(allowed=>{if(allowed&&contactRef.current.email.trim()===provided)refreshPixelIdentity(provided);});}
    saveContact();
  };

  React.useEffect(() => {
    const t = setTimeout(saveContact, 1500);
    return () => clearTimeout(t);
  }, [email, shipping.phone, shipping.name, shipping.city, shipping.state, newsletter, smsOptIn, saveContact]);

  React.useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') saveContact(true); };
    const onPageHide = () => saveContact(true);
    const ping = setInterval(() => { if (document.visibilityState === 'visible') saveContact(true); }, 2 * 60 * 1000);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      clearInterval(ping);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [saveContact]);

  const handleApplyDiscount = async (codeArg) => {
    // The sale callout passes its code; the Apply button passes a click event.
    const code = typeof codeArg === 'string' ? codeArg : discountCode;
    if (!code.trim() || submitting || discountRequest.current) return null;
    const controller = new AbortController();
    discountRequest.current = controller;
    const timer = setTimeout(() => controller.abort(), 8_000);
    setCheckingDiscount(true);
    setError(current => /discount|promo.*code/i.test(current) ? '' : current);
    setDiscountMessage('Checking…');
    let data;
    try {
      data = await applyDiscount(code, { checkoutFallback: true, signal: controller.signal });
      if (controller.signal.aborted) data = { valid: false, error: true };
    } catch {
      data = { valid: false, error: true };
    } finally {
      clearTimeout(timer);
      discountRequest.current = null;
      setCheckingDiscount(false);
    }
    if (data.valid) {
      setDiscountCode('');
      setDiscountMessage(data.retainedCode
        ? 'Your best available discount is already applied.'
        : data.checkoutFallback ? `${data.value}% checkout discount applied.` : `Code "${data.code}" applied.`);
    } else if (data.nonstacking) {
      setDiscountMessage(data.message);
    } else if (data.error) {
      setDiscountMessage('Could not check that code — please try again.');
    } else {
      setDiscountMessage('That code isn’t valid.');
      trackCart('discount_rejected', { code: isRecoveryCode(code) ? 'checkout-recovery' : code });
    }
    return data;
  };

  const goToStep = (n) => {
    setError('');
    setStep(n);
  };

  const finishOrder = async (purchase) => {
    sessionStorage.setItem('si-purchase', JSON.stringify(purchase));
    clearCheckoutProgress();
    await router.push('/success');
    clear();
  };

  // Shared by the Square card form and every Apple Pay / Google Pay button.
  const completeSquareOrder = async (token, paymentMethodLabel, overrides = {}) => {
    const { email, shipping, cart, grandTotal } = { ...latestRef.current, ...overrides };
    refreshPixelIdentity(email);
    rememberIdentity({ email, phone: shipping?.phone });
    const purchaseEventId = generateEventId();
    const res = await paymentFetch('/api/square-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        amount: grandTotal,
        items: cart,
        email,
        shipping,
        eventId: purchaseEventId,
        url: window.location.href,
        paymentMethod: paymentMethodLabel,
        attribution: getStoredAttribution(),
        sessionId: getSessionId(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Payment failed');
    await finishOrder({
      eventId: purchaseEventId,
      orderId: data.id,
      amount: grandTotal,
      contentIds: cart.map((i) => i.id),
      contents: cart.map((i) => ({ id: i.id, quantity: i.quantity })),
    });
  };

  // Step 2 wallets — the address was already entered in Step 1.
  const handleWalletPay = async (methodRef, label) => {
    setError('');
    const { email, shipping } = latestRef.current;
    if (!email.trim() || !addressComplete(shipping)) {
      setError(`Enter your email and shipping address before paying with ${label}.`);
      return;
    }
    if (!methodRef.current) return;
    setSubmitting(true);
    try {
      const token = await tokenizeWallet(methodRef.current);
      trackCart('pay_attempt', { method: label });
      await completeSquareOrder(token, label);
    } catch (err) {
      if (!err.cancelled) {
        setError(err.message || 'Something went wrong. Please try again.');
        trackCart('pay_failed', { method: label, message: err.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStepSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (step === 1 && !singlePage) {
      if (STRIPE_ONLY && !stripeDetailsReady) {
        setError(shippingAddressError || 'Enter a valid email and complete delivery address to continue.');
        return;
      }
      if (!addressComplete(shipping)) {
        setError('Enter your ZIP code so we can fill in your city and state.');
        return;
      }
      saveContact();
      trackCart('address');
      goToStep(2);
      return;
    }

    if (STRIPE_ONLY) {
      if (!stripeDetailsReady) {
        setError('Enter your email and complete shipping address before paying.');
        return;
      }
      if (singlePage) {
        saveContact();
        trackCart('address');
      }
      refreshPixelIdentity(email);
      await stripeSubmitRef.current?.();
      return;
    }

    if (!addressComplete(shipping) || !email.trim()) {
      setError('Enter your email and complete shipping address before paying.');
      return;
    }
    saveContact();
    trackCart('address');
    setSubmitting(true);
    trackCart('pay_attempt', { method: 'Card' });
    try {
      if (SQUARE_ENABLED) {
        if (!squareReady || !squareCardRef.current) {
          throw new Error('Payment form is still loading — please wait a moment and try again.');
        }
        const token = await tokenizeSquareCard(squareCardRef.current);
        await completeSquareOrder(token, 'Card');
        return;
      }

      // QuickBooks Payments backup — billing address is the shipping address.
      refreshPixelIdentity(email);
      const purchaseEventId = generateEventId();
      const [expMonth, expYear] = card.expiry.split('/').map((s) => s.trim());
      const token = await tokenizeCard(
        {
          number: card.number,
          expMonth,
          expYear: expYear && expYear.length === 2 ? `20${expYear}` : expYear,
          cvc: card.cvc,
          name: shipping.name,
          street: shipping.address,
          city: shipping.city,
          region: shipping.state,
          postalCode: shipping.zip,
        },
        process.env.NEXT_PUBLIC_QB_ENVIRONMENT || 'sandbox'
      );
      const orderShipping = { ...shipping, ...splitName(shipping.name) };
      const res = await paymentFetch('/api/qb-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          amount: grandTotal,
          items: cart,
          email,
          shipping: orderShipping,
          billing: orderShipping,
          eventId: purchaseEventId,
          url: window.location.href,
          paymentMethod: detectCardBrand(card.number.replace(/\D/g, '')),
          attribution: getStoredAttribution(),
          sessionId: getSessionId(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Payment failed');
      await finishOrder({
        eventId: purchaseEventId,
        orderId: data.id,
        amount: grandTotal,
        contentIds: cart.map((i) => i.id),
        contents: cart.map((i) => ({ id: i.id, quantity: i.quantity })),
      });
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
      trackCart('pay_failed', { method: 'Card', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaypalSuccess = async (result) => {
    // PayPal supplies the actual payer identity; never use an old form email.
    if (result.email) refreshPixelIdentity(result.email); else invalidatePixelIdentity('');
    await finishOrder({
      eventId: result.eventId,
      orderId: result.id,
      amount: result.amount,
      contentIds: cart.map((i) => i.id),
      contents: cart.map((i) => ({ id: i.id, quantity: i.quantity })),
    });
  };

  const handlePaypalError = (message) => {
    setError(message || 'PayPal checkout failed. Please try again.');
    trackCart('pay_failed', { method: 'PayPal', message });
  };

  if (!hydrated || cart.length === 0) return null;

  const totalsProps = { subtotal, discountTotal, codeDiscountAmount, appliedDiscount, shippingCost, addressEntered, grandTotal, shippingEstimate: shippingDisplayEstimate };
  const discountProps = { discountCode, setDiscountCode: editDiscountCode, discountMessage, setDiscountMessage, appliedDiscount, clearDiscount, handleApplyDiscount, canApplyDiscount, checkingDiscount, discountDisabled: submitting };
  const otherWaysReady = appleAvailable || googleAvailable;

  if (STRIPE_ONLY && checkoutVariant) {
    const oneInput = { ...bigInput, height: 52, padding: '0 12px', border: '1px solid #aaa', borderRadius: 6 };
    const section = { marginTop: 24 };
    const oneLabel = { fontSize: 14, margin: '16px 0 8px', fontWeight: 600, color: T.ink };
    const separateBillingReady = addressComplete(billing) && Boolean(billing.name.trim());
    const paymentBlock = checkingMist ? { target: 'contact', message: 'Confirm your first-order price or choose Pay regular price instead.' }
      : checkingDiscount || skipAutomaticCoupon ? { target: 'pay', message: 'Checking your order total. Please wait a moment.' }
      : !stripeDetailsReady ? { target: 'delivery', message: 'Complete your email and delivery address before paying.' }
      : !sameBilling && !separateBillingReady ? { target: 'billing', message: 'Complete the billing address or use your shipping address.' }
      : !stripeReady ? { target: 'payment', message: stripeStartupError ? 'Payment fields didn’t load. Use Retry payment fields.' : 'Secure payment is connecting. Give it a moment.' }
      : !paymentComplete ? { target: 'payment', message: 'Complete the payment details below to continue.' }
      : null;
    const paymentReady = !paymentBlock;
    const showPayment = singlePage || step === 2;
    const continueStyle = { ...bigButton, height: 54, borderRadius: 6, marginTop: 24 };
    // Preserve Stripe's original startup and measurable host on either step.
    const paymentVisibility = showPayment ? section : {
      position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none', visibility: 'hidden',
    };
    const submitDelivery = (event) => {
      event.preventDefault();
      if (!submitting && !checkingMist && step === 1) return handleStepSubmit(event);
    };
    const submitPayment = (event) => {
      event.preventDefault();
      if (!showPayment || submitting) return;
      if (!paymentBlock && !discountRequest.current && stripeSubmitRef.current) {
        setPayHelp(null);
        return handleStepSubmit(event);
      }
      const block = paymentBlock || { target: 'pay', message: 'Secure payment is connecting. Give it a moment.' };
      setPayHelp(block.target);
      const form = event.currentTarget;
      requestAnimationFrame(() => {
        const section = form.querySelector(`[data-pay-section="${block.target}"]`);
        section?.scrollIntoView({ block: 'nearest' });
        const invalid = section?.querySelector('input:invalid, select:invalid');
        if (invalid) invalid.reportValidity();
        else if (block.target === 'payment' && stripeReady && !paymentComplete) void validatePaymentRef.current?.();
        else section?.querySelector('button:not(:disabled), input, select')?.focus({ preventScroll: true });
      });
    };
    const helpAt = target => payHelp === target && paymentBlock?.target === target
      ? <p id="checkout-pay-help" role="alert" style={{ ...errorText, margin: '8px 0' }}>{paymentBlock.message}</p> : null;
    const errorNotice = error && <p role="alert" ref={errorRef} style={errorText}>{error}</p>;
    const deliveryFields = <>
      <section aria-labelledby="checkout-contact" data-pay-section="delivery">
        <h1 id="checkout-contact" style={stepTitle} ref={singlePage ? undefined : stripeStepHeadingRef} tabIndex={singlePage ? undefined : -1}>Contact</h1>
        <input type="email" placeholder="Email" aria-label="Email" value={email} onChange={(e) => { invalidatePixelIdentity(e.target.value); setEmail(e.target.value); }}
          onBlur={handleIdentityBlur} style={{ ...oneInput, marginTop: 12 }} autoComplete="email" required />
        <p style={{fontSize:11,color:T.soft}}>We use email to process your order and, when permitted, measure ads. <Link href="/privacy#privacy-choices" target="_blank">Privacy Choices</Link></p>
        {helpAt('delivery')}
        {(requestedMist || skipMistOffer) && (
          <div style={{ fontSize: 13, color: T.soft, marginTop: 8 }} aria-live="polite">
            {confirmedMist ? 'First-order offer applied: Daddy for $14.'
              : skipMistOffer ? 'Daddy is in your bag at its regular price.'
              : checkingMist ? 'Enter your checkout email to confirm the $14 first-order offer.'
              : mistCheck === 'retry' ? 'We couldn’t confirm first-order pricing. You can continue at the regular price or remove Daddy.'
              : 'The first-order offer is unavailable for this email. Daddy remains at the regular price.'}
            <button type="button" disabled={submitting} onClick={() => { remove(ADDON_ID); setSkipMistOffer(false); }} style={{ marginLeft: 8 }}>Remove Daddy</button>
          </div>
        )}
        <label style={checkboxLabel}>
          <input type="checkbox" checked={newsletter} onChange={changeNewsletter} />
          Email me with news and offers
        </label>
        {String(shipping.phone || '').replace(/\D/g, '').length >= 10 && (
          <>
            <label style={checkboxLabel}>
              <input type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} />
              Text me new drops and offers
            </label>
            <p style={{ margin: '6px 0 0 26px', fontSize: 11, lineHeight: 1.5, color: T.soft }}>{SMS_CONSENT_TEXT}</p>
          </>
        )}
      </section>
      <section style={section} aria-labelledby="checkout-delivery">
        <h2 id="checkout-delivery" style={stepTitle}>Delivery</h2>
        <label htmlFor="checkout-country" style={{ display: 'block', ...oneLabel }}>Country/Region</label>
        <select id="checkout-country" aria-label="Country/Region" defaultValue="United States" style={{ ...oneInput, marginBottom: 8 }}>
          <option>United States</option>
        </select>
        <div onBlur={handleIdentityBlur}>
          <AddressFields value={shipping} onChange={setShipping} idPrefix="ship" inputStyle={oneInput} simplified allowPuertoRico />
        </div>
        {shippingAddressError && shipping.zip.length >= 5 && shipping.state && <p role="alert">{shippingAddressError}</p>}
      </section>
    </>;
    const billingFields = <div data-pay-section="billing">
      {helpAt('billing')}
      <label style={{ ...checkboxLabel, marginTop: 0 }}>
        <input type="checkbox" checked={sameBilling} onChange={(e) => setSameBilling(e.target.checked)} />
        Use shipping address as billing address
      </label>
      {!sameBilling && <div style={{ marginTop: 12 }}>
        <AddressFields value={billing} onChange={setBilling} idPrefix="bill" inputStyle={oneInput} simplified allowPuertoRico />
      </div>}
    </div>;
    const paymentFields = (
      <section style={paymentVisibility} aria-hidden={!showPayment} inert={showPayment ? undefined : ''} aria-labelledby="checkout-payment" data-pay-section="payment">
        <h2 id="checkout-payment" style={stepTitle}>Payment</h2>
        {helpAt('payment')}
        <p style={{ fontSize: 14, color: T.soft, margin: '8px 0 12px' }}>All transactions are secure and encrypted.</p>
        {!checkingMist && (skipAutomaticCoupon ? <p role="status">Preparing your order total…</p>
          : <DeferredStripePayment validateRef={validatePaymentRef} onComplete={setPaymentComplete} onStartupError={setStripeStartupError}
          submitRef={stripeSubmitRef} onReady={setStripeReady} onBusy={setSubmitting} disabled={submitting} onError={setError}
          getBillingAddress={() => sameBilling ? shipping : separateBillingReady ? billing : null}
          getPayload={() => ({ amount: grandTotal, items: pricedCart, email, shipping, firstOrderMistEmail: confirmedMist ? emailForMist : undefined,
             discountCode: checkoutDiscountCode, freeShipping: shippingCost === 0, shippingProtection: 0,
            eventId: generateEventId(), url: window.location.href, attribution: getStoredAttribution(), sessionId: getSessionId() })} />)}
        {singlePage && <>
          <h3 style={{ ...stepTitle, margin: '24px 0 8px' }}>Billing address</h3>
          {billingFields}
        </>}
      </section>
    );
    const payButton = <button type="submit" disabled={submitting} aria-disabled={!paymentReady || undefined}
      aria-describedby={payHelp && paymentBlock ? 'checkout-pay-help' : undefined}
      onClick={e => {
        if (paymentReady) return;
        e.preventDefault();
        submitPayment({ preventDefault() {}, currentTarget: e.currentTarget.form });
      }}
      style={{ ...continueStyle, opacity: submitting || !paymentReady ? 0.6 : 1 }}>
      {submitting ? 'Processing…' : 'Place your order'}
    </button>;
    return (
      <OnePageCheckout total={grandTotal}
        summary={<OrderSummaryPanel cart={pricedCart} setQty={setQty} {...totalsProps} {...discountProps} codeDiscountAmount={checkoutCodeSavings} shippingEstimate={shippingDisplayEstimate} />}>
        <div ref={formTopRef} />
        <form onSubmit={showPayment ? submitPayment : submitDelivery} style={{ position: 'relative' }}
          aria-label={singlePage ? undefined : showPayment ? 'Payment details' : 'Contact and delivery'}>
          {checkingMist ? <p data-pay-section="contact" style={{ fontSize: 13, color: T.soft }}>
            {helpAt('contact')}
            Express pay is available after we confirm your first-order price.
            <button type="button" onClick={() => setSkipMistOffer(true)} style={{ marginLeft: 8 }}>Pay regular price instead</button>
          </p> : <ExpressStripeCheckout amount={grandTotal} items={pricedCart} discountCode={checkoutDiscountCode}
            firstOrderMistEmail={confirmedMist ? emailForMist : undefined}
            freeShipping={shippingCost === 0} preparing={skipAutomaticCoupon} disabled={submitting || checkingDiscount} onBusy={setSubmitting}
            getContext={() => ({ eventId: generateEventId(), url: window.location.href, attribution: getStoredAttribution(), sessionId: getSessionId(), visitorId: getVisitorId() })} />}
          {!singlePage && <p aria-live="polite" style={{ color: T.soft, fontSize: 13, fontWeight: 600, margin: '0 0 12px' }}>
            {step === 1 ? 'Step 1 of 2 · Delivery' : 'Step 2 of 2 · Payment'}
          </p>}
          {(singlePage || !showPayment) && deliveryFields}
          {!singlePage && !showPayment && <>
            {errorNotice}
            <button type="submit" disabled={submitting || checkingMist} style={{ ...continueStyle, opacity: submitting || checkingMist ? 0.6 : 1 }}>Continue to payment</button>
          </>}
          {showPayment && !singlePage && <div data-pay-section="delivery" style={{ background: '#fafafa', border: '1px solid #ddd', borderRadius: 6, padding: 16, fontSize: 13, lineHeight: 1.5 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px 12px', marginBottom: 8 }}>
              <h2 ref={stripeStepHeadingRef} tabIndex={-1} style={stepTitle}>Delivering to</h2>
              <button type="button" disabled={submitting} onClick={() => goToStep(1)}
                style={{ border: 0, padding: '4px 0', background: 'transparent', color: T.ink, font: 'inherit', textDecoration: 'underline', cursor: submitting ? 'default' : 'pointer' }}>
                Back to delivery
              </button>
            </div>
            {helpAt('delivery')}
            {shipping.name?.trim() && <div style={{ overflowWrap: 'anywhere' }}>{shipping.name.trim()}</div>}
            <div style={{ overflowWrap: 'anywhere' }}>{email.trim()}</div>
            <div style={{ overflowWrap: 'anywhere' }}>{[shipping.address, shipping.apt, shipping.city, `${shipping.state} ${shipping.zip}`].filter(Boolean).join(', ')}</div>
          </div>}
          {showPayment && !singlePage && (
            <section style={section} aria-labelledby="checkout-billing">
              <h2 id="checkout-billing" style={{ ...stepTitle, marginBottom: 8 }}>Billing address</h2>
              {billingFields}
            </section>
          )}
          {paymentFields}
          {showPayment && <>
            {errorNotice}
            <div data-pay-section="pay">
              {helpAt('pay')}
              <CheckoutPayReview items={pricedCart} total={grandTotal} provisional={!addressEntered || Boolean(shippingAddressError) || checkingDiscount || checkingMist || skipAutomaticCoupon}
                arrivalEligible={arrivalEligible} deliveryFallback={addressEntered ? shippingDisplayEstimate?.short : null} />
              {payButton}
            </div>
          </>}
        </form>
      </OnePageCheckout>
    );
  }


  return (
    <div>
      <header className="desktop-topbar" style={topbar}>
        <div style={{ ...S.wrap, display: 'flex', alignItems: 'center', justifyContent: 'center', height: 112 }}>
          <Link href="/" style={{ textDecoration: 'none' }}>
            <span style={{ fontFamily: T.display, fontSize: 26, color: T.ink }}>SMELLS — ICONIC</span>
          </Link>
        </div>
      </header>

      <header className="mobile-topbar" style={mobileTopbar}>
        <Link href="/" style={{ textDecoration: 'none' }}>
          <span style={{ fontFamily: T.display, fontSize: 18, color: T.ink }}>SMELLS — ICONIC</span>
        </Link>
      </header>

      <div className="checkout-grid" style={checkoutGrid}>
        <div className="form-col" style={formCol}>
          {!checkoutVariant && <p role="status">Loading checkout…</p>}
          <div style={{ display: checkoutVariant ? undefined : 'none' }}>
          <div ref={formTopRef} />
          <details className="mobile-order-summary">
            <summary className="summary-toggle">
              <span className="summary-closed">Show order summary <span aria-hidden="true">⌄</span></span>
              <span className="summary-open">Hide order summary <span aria-hidden="true">⌃</span></span>
              <strong>{`${grandTotal.toFixed(2)}`}</strong>
            </summary>
            <OrderSummaryPanel cart={cart} setQty={setQty} {...totalsProps} {...discountProps} />
          </details>
          {STRIPE_ONLY && singlePage && <div ref={setExpressTarget} />}

          <form
            onSubmit={handleStepSubmit}
            onKeyDown={(e) => {
              if (step === 2 && e.key === 'Enter' && e.target.type !== 'submit') e.preventDefault();
            }}
          >
            {(step === 1 || singlePage) && (
              <section style={{ marginTop: 28 }}>
                <h1 style={stepTitle}>Contact</h1>

                <div style={{ marginTop: 18 }}>
                  <input
                    type="email"
                    aria-label="Email"
                    placeholder="Email"
                    value={email}
                    onChange={(e) => { invalidatePixelIdentity(e.target.value); setEmail(e.target.value); }}
                    onBlur={handleIdentityBlur}
                    style={bigInput}
                    autoComplete="email"
                    required
                  />
                  <p style={{fontSize:11,color:T.soft}}>We use email to process your order and, when permitted, measure ads. <Link href="/privacy#privacy-choices" target="_blank">Privacy Choices</Link></p>
                  <label style={checkboxLabel}>
                    <input type="checkbox" checked={newsletter} onChange={changeNewsletter} />
                    Email me with news and offers
                  </label>
                  {String(shipping.phone || '').replace(/\D/g, '').length >= 10 && (
                    <>
                      <label style={checkboxLabel}>
                        <input type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} />
                        Text me new drops and offers
                      </label>
                      <p style={{ margin: '6px 0 0 26px', fontSize: 11, lineHeight: 1.5, color: T.soft }}>{SMS_CONSENT_TEXT}</p>
                    </>
                  )}
                </div>

                <h2 style={{ ...stepTitle, marginTop: 24, marginBottom: 12 }}>Delivery</h2>
                <div onBlur={handleIdentityBlur}>
                  <p style={fieldGroupLabel}>Country/region</p>
                  <div className="shipping-method" style={{ marginBottom: 16 }}><span>United States</span></div>
                  <p style={fieldGroupLabel}>Shipping address</p>
                  <AddressFields value={shipping} onChange={setShipping} idPrefix="ship" inputStyle={bigInput} simplified allowPuertoRico />
                  {shippingAddressError && shipping.zip.length >= 5 && shipping.state && <p role="alert">{shippingAddressError}</p>}
                </div>
                <div style={{ marginTop: 24 }}>
                  <p style={fieldGroupLabel}>Shipping method</p>
                  <ShippingMethod puertoRico={puertoRico} estimate={shippingDisplayEstimate} shippingCost={shippingCost} className="shipping-method" />
                </div>

                {!singlePage && error && <p ref={errorRef} style={errorText}>{error}</p>}

                <button type="submit" style={{ ...bigButton, marginTop: 24, display: singlePage ? 'none' : undefined }} disabled={submitting}>
                  Continue to payment
                </button>

                {!singlePage && (
                  <div className="mobile-reviews-carousel">
                    <ReviewsCarousel reviews={featuredReviews} />
                  </div>
                )}
              </section>
            )}

            {paymentVisible && (
              <section style={{ marginTop: 28 }}>
                <h2 style={stepTitle}>Payment</h2>
                <p style={{ fontSize: 13, color: T.soft, marginTop: 10 }}>All transactions are secure and encrypted.</p>

                {/* Every way to pay other than typing a card, stacked above
                    the card box — each shows only when it's available.
                    Google Pay's container stays in the DOM (hidden) because
                    Square's attach() needs it by id. */}
                {!STRIPE_ONLY && <>
                <div style={{ marginTop: 20 }}>
                  <ShopPayWallet email={email} shippingCost={shippingCost} grandTotal={grandTotal}
                    purchaseKey="si-purchase" onBusy={setSubmitting} onError={setError} />
                  <div style={{ display: (appleAvailable || googleAvailable) ? 'grid' : 'none', gridTemplateColumns: (appleAvailable && googleAvailable) ? '1fr 1fr' : '1fr', gap: 10, marginBottom: 10 }}>
                    <div style={{ display: appleAvailable ? 'block' : 'none' }}>
                      <button
                        type="button"
                        className="apple-pay-button"
                        aria-label="Apple Pay"
                        disabled={submitting}
                        onClick={() => handleWalletPay(appleMethodRef, 'Apple Pay')}
                      />
                    </div>
                    <div style={{ display: googleAvailable ? 'block' : 'none' }}>
                      <div id="google-pay-button" style={walletButtonContainer} />
                    </div>
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <PayPalButton
                      amount={grandTotal}
                      items={cart}
                      url={typeof window !== 'undefined' ? window.location.href : ''}
                      disabled={submitting}
                      onSuccess={handlePaypalSuccess}
                      onError={handlePaypalError}
                    />
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <PayPalButton
                      fundingSource="venmo"
                      amount={grandTotal}
                      items={cart}
                      url={typeof window !== 'undefined' ? window.location.href : ''}
                      disabled={submitting}
                      onSuccess={handlePaypalSuccess}
                      onError={handlePaypalError}
                    />
                  </div>
                  <p style={{ fontSize: 12, color: T.soft, textAlign: 'center', margin: '12px 0 0' }}>
                    {otherWaysReady ? 'or pay by card' : ''}
                  </p>
                </div>

                </>}

                {STRIPE_ONLY && (
                  stripeDetailsReady && (!singlePage || expressTarget) ? (
                    <StripeCheckoutButton expressTarget={singlePage ? expressTarget : null} onExpressConfirm={singlePage ? () => { saveContact(); trackCart('address'); } : undefined} getBillingAddress={() => sameBilling ? shipping : addressComplete(billing) && billing.name.trim() ? billing : null} submitRef={stripeSubmitRef} onReady={setStripeReady} onBusy={setSubmitting} disabled={submitting} onError={setError} getPayload={() => ({ amount: grandTotal, items: cart, email, shipping, discountCode: checkoutDiscountCode, freeShipping: shippingCost === 0, shippingProtection: 0, eventId: generateEventId(), url: window.location.href, attribution: getStoredAttribution(), sessionId: getSessionId() })} />
                  ) : (
                    <p className="payment-placeholder">Enter your email and shipping address to see available payment methods.</p>
                  )
                )}

                {!STRIPE_ONLY && <>
                <div style={{ ...paymentList, marginTop: 20 }}>
                  <div style={accordionRow}>
                    <span style={stepTitle}>Credit or Debit Card</span>
                  </div>
                  <div style={accordionBody}>
                    {SQUARE_ENABLED ? (
                      <>
                        {/* Square renders its own number/expiry/CVC/ZIP fields here. */}
                        <div id="square-card-container" style={squareCardContainer} />
                        {!squareReady && !squareError && (
                          <p style={{ fontSize: 12, color: T.soft, marginTop: 8 }}>Loading payment form…</p>
                        )}
                        {squareError && <p style={{ fontSize: 12, color: '#a13d2b', marginTop: 8 }}>{squareError}</p>}
                        <div className="card-reassurance">
                          <span className="accepted-card-logos" role="img" aria-label="Visa, Mastercard, American Express and Discover accepted">
                            {/* Official Square artwork; show its four major US card brands. */}
                            <img src="/images/square-accepted-cards.png" alt="" width="6033" height="462" />
                          </span>
                          <p><span aria-hidden="true">🔒</span> Secure checkout powered by Square.<br />Your card details are encrypted and never stored on our servers.</p>
                        </div>
                      </>
                    ) : (
                      <>
                        <input
                          placeholder="Card number"
                          value={card.number}
                          onChange={(e) => setCard({ ...card, number: formatCardNumber(e.target.value.replace(/\D/g, '').slice(0, 16)) })}
                          style={bigInput}
                          inputMode="numeric"
                          autoComplete="cc-number"
                          required
                        />
                        <div className="row-2" style={{ marginTop: 8 }}>
                          <input
                            placeholder="Expiration (MM/YY)"
                            value={card.expiry}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                              setCard({ ...card, expiry: digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits });
                            }}
                            style={bigInput}
                            inputMode="numeric"
                            maxLength={5}
                            autoComplete="cc-exp"
                            required
                          />
                          <input
                            placeholder="Security code"
                            value={card.cvc}
                            onChange={(e) => setCard({ ...card, cvc: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                            style={bigInput}
                            type="password"
                            inputMode="numeric"
                            autoComplete="cc-csc"
                            required
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>

                </>}
                <div style={{ marginTop: 20 }}>
                  <p style={{ ...stepTitle, marginBottom: 8 }}>Billing address</p>
                  {STRIPE_ONLY && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                      <input type="checkbox" checked={sameBilling} disabled={submitting} onChange={(event) => setSameBilling(event.target.checked)} />
                      Use shipping address for billing
                    </label>
                  )}
                  {STRIPE_ONLY && !sameBilling ? (
                    <AddressFields value={billing} onChange={setBilling} idPrefix="bill" inputStyle={bigInput} simplified allowPuertoRico />
                  ) : <div style={billingRecap}>
                    <CheckIcon style={{ color: T.ink, flexShrink: 0, marginTop: 3 }} />
                    <div>
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>Same as shipping address</div>
                      <div style={{ color: T.soft, fontSize: 13, lineHeight: 1.6 }}>
                        {shipping.name}<br />
                        {shipping.address}{shipping.apt ? `, ${shipping.apt}` : ''}<br />
                        {shipping.city}, {shipping.state} {shipping.zip}
                      </div>
                    </div>
                  </div>}
                </div>

                {error && <p ref={errorRef} style={errorText}>{error}</p>}

                <CheckoutPayReview items={pricedCart} total={grandTotal} provisional={!addressEntered || Boolean(shippingAddressError) || checkingDiscount || checkingMist || skipAutomaticCoupon}
                arrivalEligible={arrivalEligible} deliveryFallback={addressEntered ? shippingDisplayEstimate?.short : null} />
                <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                  <button type="button" onClick={() => goToStep(1)} style={{ ...bigButtonSecondary, display: singlePage ? 'none' : undefined }} disabled={submitting}>
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || (STRIPE_ONLY ? !stripeReady : (SQUARE_ENABLED && !squareReady))}
                    style={{ ...bigButton, flex: 1, opacity: submitting || (STRIPE_ONLY ? !stripeReady : (SQUARE_ENABLED && !squareReady)) ? 0.6 : 1 }}
                  >
                    {submitting ? 'Processing…' : 'Place your order'}
                  </button>
                </div>

                <div className="mobile-reviews-carousel">
                  <ReviewsCarousel reviews={featuredReviews} />
                </div>

                <div style={secureNote}>
                  <LockIcon />
                  <span>256-bit SSL encrypted &middot; your card details never touch our servers</span>
                </div>
                <p style={{ fontSize: 11, color: T.soft, textAlign: 'center', marginTop: 8 }}>
                  {`Payments securely processed by ${STRIPE_ONLY ? 'Stripe' : SQUARE_ENABLED ? 'Square' : 'QuickBooks Payments (Intuit)'}`}
                </p>
              </section>
            )}
          </form>
          </div>
        </div>

        <aside className="order-summary" style={summaryCol}>
          <div style={{ maxHeight: 340, overflowY: 'auto', marginBottom: 20 }}>
            <OrderItemList cart={cart} setQty={setQty} />
          </div>

          <Totals {...totalsProps} big />
          <CheckoutDiscount {...discountProps} />

          <FeaturedReviews reviews={featuredReviews} />
        </aside>
      </div>

      <div style={reassuranceWrap}>
        <div className="reassurance-grid" style={reassuranceGrid}>
          {[
            [ShipIcon, puertoRico ? 'Puerto Rico delivery' : 'Fast shipping', puertoRico ? 'Allow extra transit time.' : 'Ships within 1 business day.'],
            [ReturnIcon, '45-day guarantee', 'Full refund within 45 days, even if opened. Free returns.'],
            [LockIcon, 'Secure checkout', `Payments encrypted and processed by ${STRIPE_ONLY ? 'Stripe' : SQUARE_ENABLED ? 'Square' : 'Intuit'}.`],
            [LeafIcon, 'Vegan & cruelty-free', 'Every formula, always.'],
          ].map(([Icon, title, copy]) => (
            <div key={title} style={reassuranceItem}>
              <Icon style={{ color: T.ink, flexShrink: 0 }} />
              <div>
                <div style={{ fontFamily: T.sans, fontSize: 13, fontWeight: 700, color: T.ink }}>{title}</div>
                <div style={{ fontSize: 12, color: T.soft, marginTop: 2 }}>{copy}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={legalLinks}>
        <Link href="/terms">Terms & Conditions</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/privacy#privacy-choices" target="_blank">Privacy Choices / Do Not Sell or Share</Link>
        <Link href="/returns">Return Policy</Link>
        <Link href="/shipping">Shipping Policy</Link>
      </div>

      <style jsx>{`
        :global(#square-card-container .sq-card-message:empty) { display: none; }
        .card-reassurance { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; padding-top: 14px; }
        .accepted-card-logos { display: block; flex: 0 0 180px; width: 180px; height: 24px; overflow: hidden; }
        .accepted-card-logos img { display: block; width: auto; max-width: none; height: 24px; }
        .card-reassurance p { margin: 0; font-size: 11px; line-height: 1.5; color: #605750; }
        :global(body) { background: #FFFFFF; }
        :global(.row-2) { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .mobile-topbar { display: none; }
        .checkout-grid { grid-template-columns: minmax(0, 1.17fr) minmax(0, 1fr); }
        .form-col { min-width: 0; padding: 32px 42px; }
        .shipping-method { display: flex; justify-content: space-between; gap: 12px; padding: 14px 16px; border: 1px solid #b8b8b8; border-radius: 8px; font-size: 14px; }
        .payment-placeholder { padding: 16px; border: 1px solid #ddd; border-radius: 8px; color: ${T.soft}; font-size: 14px; }
        form :global(input:not([type="checkbox"]):focus-visible), form :global(select:focus-visible) { outline: 2px solid ${T.ink} !important; outline-offset: 1px; }
        .reassurance-grid { grid-template-columns: repeat(4, 1fr); }
        @media (max-width: 860px) {
          .reassurance-grid { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 480px) {
          .reassurance-grid { grid-template-columns: 1fr; }
        }
        .order-summary { display: block; }
        @media (min-width: 861px) {
          .order-summary {
            position: sticky;
            top: 24px;
            align-self: start;
            max-height: calc(100vh - 48px);
            overflow-y: auto;
          }
        }
        .mobile-order-summary { display: block; margin: 0 -20px; padding: 0 20px 14px; background: #fafafa; border-block: 1px solid #ebebeb; }
        .summary-toggle { display: flex; align-items: center; justify-content: space-between; min-height: 50px; margin-bottom: -14px; gap: 16px; list-style: none; cursor: pointer; font-size: 14px; color: ${T.ink}; }
        .summary-toggle::-webkit-details-marker { display: none; }
        .summary-toggle strong { font-size: 17px; white-space: nowrap; }
        .summary-open { display: none; }
        details[open] .summary-toggle { margin-bottom: 4px; }
        details[open] .summary-closed { display: none; }
        details[open] .summary-open { display: inline; }
        .mobile-reviews-carousel { display: none; }
        @media (max-width: 860px) {
          .checkout-grid { grid-template-columns: 1fr; }
          .desktop-topbar { display: none; }
          .mobile-topbar { display: flex; }
          .order-summary { display: none; }
          .form-col { padding: 0 20px 30px; border-right: 0 !important; }
          .mobile-reviews-carousel { display: block; margin-top: 20px; }
        }
        @media (min-width: 861px) {
          .mobile-order-summary { display: none; }
        }
        .apple-pay-button {
          display: inline-block;
          width: 100%;
          height: 48px;
          border: none;
          border-radius: 6px;
          cursor: pointer;
          -webkit-appearance: -apple-pay-button;
          -apple-pay-button-type: buy;
          -apple-pay-button-style: black;
        }
        @supports not (-webkit-appearance: -apple-pay-button) {
          .apple-pay-button { display: none; }
        }
      `}</style>
    </div>
  );
}

// Checkout is pure white rather than the site's cream (T.white), set on
// <body> too via the :global(body) rule in the page's <style jsx>.
const WHITE = '#FFFFFF';

const topbar = { borderBottom: `1px solid ${T.line}`, textAlign: 'center' };
// display is deliberately not set inline — the media query shows it on mobile.
const mobileTopbar = {
  alignItems: 'center', justifyContent: 'center',
  padding: '18px 20px', borderBottom: `1px solid ${T.line}`, background: WHITE,
};
const checkoutGrid = { display: 'grid', maxWidth: 1160, margin: '0 auto', rowGap: 20 };
const formCol = { borderRight: `1px solid ${T.line}` };
const summaryCol = { minWidth: 0, padding: '32px 36px', background: '#fafafa' };
const secureNote = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14, fontSize: 12, color: T.soft };
const stepTitle = { fontFamily: T.sans, fontWeight: 700, fontSize: 18, margin: 0, color: T.ink, lineHeight: '24px' };
const fieldGroupLabel = {
  fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', color: T.soft, fontWeight: 700, marginBottom: 10,
};
// 16px+ text so iOS Safari doesn't zoom the page when a field is tapped.
const bigInput = {
  width: '100%', height: 52, padding: '0 14px', border: `1px solid ${T.line}`, background: WHITE,
  fontFamily: T.sans, fontSize: 16, fontWeight: 400, color: T.ink, boxSizing: 'border-box', borderRadius: 8,
};
const bigButton = {
  ...S.btnFill, width: '100%', height: 56, borderRadius: 8, justifyContent: 'center',
  fontSize: 15, letterSpacing: 'normal', textTransform: 'none', fontWeight: 700,
};
const bigButtonSecondary = {
  ...S.btnOutline, height: 60, borderRadius: 14, justifyContent: 'center', padding: '0 26px',
  fontSize: 15, letterSpacing: 'normal', textTransform: 'none', fontWeight: 700,
};
const smallOutlineButton = {
  ...S.btnOutline, height: 58, borderRadius: 14, justifyContent: 'center', padding: '0 22px',
  fontSize: 13, letterSpacing: 'normal', textTransform: 'none', fontWeight: 700,
};
const checkboxLabel = { display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, color: T.soft };
const paymentList = { border: `1.5px solid ${T.ink}`, borderRadius: 14, background: WHITE, overflow: 'hidden' };
const accordionRow = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  padding: '18px 18px', borderBottom: `1px solid ${T.line}`, background: WHITE,
};
const accordionBody = { padding: '16px 18px', background: WHITE };
const squareCardContainer = { minHeight: 48 };
const walletButtonContainer = { width: '100%', height: 48, border: 'none', overflow: 'hidden' };
const billingRecap = {
  display: 'flex', gap: 12, padding: 16, border: `1.5px solid ${T.line}`, borderRadius: 14, background: WHITE, fontSize: 14,
};
const reviewCard = { padding: 16, border: `1.5px solid ${T.line}`, borderRadius: 14, background: WHITE, fontSize: 14 };
const featuredReviewsWrap = { marginTop: 28, paddingTop: 24, borderTop: `1px solid ${T.line}` };
const featuredReviewCard = { padding: 16, border: `1.5px solid ${T.line}`, borderRadius: 14, background: T.paper, marginTop: 12 };
const carouselDots = { display: 'flex', justifyContent: 'center', gap: 6, marginTop: 10 };
const carouselDot = { width: 6, height: 6, borderRadius: '50%' };
const errorText = { color: '#a13d2b', fontSize: 13, marginTop: 16 };
const qtyBtn = {
  width: 26, height: 26, border: `1px solid ${T.line}`, background: 'transparent',
  fontSize: 14, lineHeight: 1, color: T.ink, padding: 0, cursor: 'pointer',
};
const summaryItem = { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0' };
const summaryImgWrap = { position: 'relative', width: 48, height: 48, flexShrink: 0, overflow: 'hidden', border: `1px solid ${T.line}`, background: WHITE };
const summaryRow = { display: 'flex', justifyContent: 'space-between', padding: '8px 0', fontSize: 14 };
const reassuranceWrap = { borderTop: `1px solid ${T.line}`, background: WHITE };
const reassuranceGrid = { maxWidth: 1280, margin: '0 auto', padding: '32px 40px', display: 'grid', gap: 24 };
const reassuranceItem = { display: 'flex', alignItems: 'flex-start', gap: 12 };
const legalLinks = {
  display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 20,
  maxWidth: 1280, margin: '0 auto', padding: '24px 40px 36px',
  fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: T.soft,
  borderTop: `1px solid ${T.line}`,
};
