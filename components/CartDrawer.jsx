import React from 'react';
import Link from 'next/link';
import { T, S } from '../lib/theme';
import ProductVisual from './ProductVisual';
import PopularBadge from './PopularBadge';
import { trackCart } from '../lib/cartTracking';
import { loadStripe, preconnectStripe } from '../lib/stripeJs';
import { automaticCheckoutDiscount } from '../lib/automaticCheckoutDiscount';
import { discountableCents } from '../lib/bodySprayPolicy';
import TopBanner from './TopBanner';
import { shippingFor } from '../lib/shipping';
import { useVariant, exposeExperiment } from '../lib/experiments';
import { ADDON_ID, ADDON_PRICE, MIST_TEST, canOfferMist, hasMistOffer } from '../lib/firstOrderMist';
import { getProductById, UPSELL_ID, UPSELL_PRICE, thumbImages } from '../lib/products';


export default function CartDrawer({
  cart, open, onClose, add, remove, setQty, total,
  appliedDiscount, codeDiscountAmount, discountedTotal,
}) {
  // Babygirl Solid Perfume, offered under the items until it's in the bag —
  // at UPSELL_PRICE, since the cart always has another item when it shows
  // (lib/useCart.js priceCart).
  const upsell = getProductById(UPSELL_ID);
  const showUpsell = Boolean(upsell && add && cart.length > 0 && !cart.some((i) => i.id === upsell.id));

  const subtotal = cart.reduce((sum, item) => sum + (item.originalPrice ?? item.price) * item.quantity, 0);
  const discountTotal = subtotal - total;
  const shippingCost = shippingFor(total);
  const checkoutCtaVariant = useVariant('cart_checkout_cta');
  const firstOrderArm = useVariant(MIST_TEST);
  const daddy = getProductById(ADDON_ID);
  const eligibleMistBag = Boolean(add && daddy && !daddy.archived && canOfferMist(cart));
  React.useEffect(() => {
    if (open && eligibleMistBag) exposeExperiment(MIST_TEST);
  }, [open, eligibleMistBag]);



  // Warm the shared Stripe script once the buyer opens a nonempty cart.
  // No payment session is created until they actually reach checkout.
  const warmStripe = open && cart.length > 0;
  const warmCoupon = warmStripe && !appliedDiscount && discountableCents(cart) > 0;
  React.useEffect(() => {
    if (warmStripe && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
        process.env.NEXT_PUBLIC_STRIPE_EXPRESS_EARLY_ENABLED !== 'false') {
      preconnectStripe();
      loadStripe().catch(() => {});
    }
  }, [warmStripe]);
  React.useEffect(() => {
    if (warmCoupon && process.env.NEXT_PUBLIC_STRIPE_CHECKOUT_ENABLED === 'true') automaticCheckoutDiscount();
  }, [warmCoupon]);

  // Cart drop-off report (lib/cartFunnel.js): opening the cart, and closing
  // it again without heading to checkout — with what they were looking at
  // (shipping charge, total, how long the cart was open).
  const openedAtRef = React.useRef(0);
  const checkoutClickedRef = React.useRef(false);
  const latestCartRef = React.useRef({});
  latestCartRef.current = { cart, shippingCost, discountedTotal };
  React.useEffect(() => {
    const { cart: items, shippingCost: shipping, discountedTotal: due } = latestCartRef.current;
    if (open && items.length > 0) {
      exposeExperiment('cart_checkout_cta');
      openedAtRef.current = Date.now();
      checkoutClickedRef.current = false;
      // A beat after the add-to-cart ping (adding opens the cart), so the
      // two don't race to update the visitor's trail.
      setTimeout(() => trackCart('cart_open'), 700);
    } else if (!open && openedAtRef.current) {
      if (!checkoutClickedRef.current && items.length > 0) {
        trackCart('cart_closed', {
          shipping,
          subtotal: due,
          dwellSec: (Date.now() - openedAtRef.current) / 1000,
          items: items.map((i) => i.name),
        });

      }
      openedAtRef.current = 0;
    }
  }, [open]);

  return (
    <>
      <div
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0, background: 'rgba(21,17,13,0.4)', zIndex: 200,
          opacity: open ? 1 : 0, pointerEvents: open ? 'auto' : 'none', transition: 'opacity .3s',
        }}
      />
      <aside
        style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(420px, 100%)', zIndex: 201,
          background: T.white, borderLeft: `1px solid ${T.line}`, padding: '32px 30px',
          transform: open ? 'translateX(0)' : 'translateX(100%)', transition: 'transform .35s ease',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}
      >
        {/* The page's banner sits under the overlay, so the drawer carries
            its own copy and the banner stays visible while it's open. */}
        <div style={{ margin: '-32px -30px 24px', flexShrink: 0 }}><TopBanner forcePromo /></div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexShrink: 0 }}>
          <span style={S.label}>Your cart</span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: T.ink }}>×</button>
        </div>

        {cart.length > 0 && (
          <p style={{ fontSize: 12, color: T.ink, margin: '0 0 20px', flexShrink: 0 }}>
            Ships within 1 business day.
          </p>
        )}

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {cart.length === 0 && <p style={{ color: T.soft, fontSize: 14 }}>Your cart is empty.</p>}
          {cart.map((item) => (
            <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 14, padding: '18px 0', borderBottom: `1px solid ${T.line}` }}>
              <div style={{ display: 'flex', gap: 14 }}>
                <div style={itemImg}>
                  <ProductVisual id={item.id} images={thumbImages(item)} alt={item.name} width={56} />
                </div>
                <div>
                  <div style={{ fontFamily: T.display, fontWeight: 300, fontSize: 20 }}>{item.name}</div>
                  <PopularBadge />
                  {item.plan === 'subscribe' && (
                    <div style={subscribeNote}>Subscribe &amp; save · every 2 months</div>
                  )}
                  <div style={{ fontSize: 12, color: T.soft, marginTop: 2 }}>${item.price} · {item.size}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
                    <button
                      onClick={() => {
                        if (item.quantity <= 1) trackCart('item_removed', { name: item.name });
                        setQty(item.id, item.quantity - 1);
                      }}
                      style={qtyBtn}
                    >−</button>
                    <span style={{ fontSize: 13 }}>{item.quantity}</span>
                    <button onClick={() => setQty(item.id, item.quantity + 1)} style={qtyBtn}>+</button>
                  </div>
                </div>
              </div>
              <button onClick={() => { trackCart('item_removed', { name: item.name }); remove(item.id); }} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: T.soft, alignSelf: 'flex-start' }}>Remove</button>
            </div>
          ))}

        {eligibleMistBag && firstOrderArm === 'with_addon' && (
          <div style={upsellBox}>
            <div style={upsellImg}><ProductVisual id={daddy.id} images={thumbImages(daddy)} alt={daddy.name} width={64} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ ...S.label, fontSize: 9 }}>First order · second mist half off</div>
              <div style={{ fontSize: 16, fontWeight: 600, marginTop: 4 }}>Daddy Is a State of Mind</div>
              <div style={{ fontSize: 12, color: T.soft, marginTop: 2 }}>Smoky tobacco, saffron and burnt vanilla. <strong>${ADDON_PRICE}</strong> on your first order, confirmed at checkout.</div>
            </div>
            <button type="button" aria-label="Add Daddy first-order offer" onClick={() => add(daddy, 1, { firstOrderMist: true })}
              style={{ ...S.btnFill, height: 38, padding: '0 12px', flexShrink: 0 }}>Add</button>
          </div>
        )}
        {hasMistOffer(cart) && (
          <p style={{ fontSize: 12, color: T.soft }}>
            <strong>Save $14 on your first order.</strong> The price is confirmed with your checkout email. No code needed.
          </p>
        )}

        {showUpsell && (
          <div style={upsellBox}>
            <div style={upsellImg}><ProductVisual id={upsell.id} images={thumbImages(upsell)} alt={upsell.name} width={64} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ ...S.label, fontSize: 9 }}>Add the solid perfume</div>
              <div style={{ fontFamily: T.display, fontWeight: 300, fontSize: 17, marginTop: 4 }}>{upsell.name}</div>
              <div style={{ fontSize: 12, color: T.soft, marginTop: 2 }}>
                Babygirl to go · <strong style={{ color: T.ink }}>${UPSELL_PRICE}</strong> <s>${upsell.price}</s> with your order
              </div>
            </div>
            <button
              type="button"
              onClick={() => add({ ...upsell, price: UPSELL_PRICE }, 1, { upsell: true })}
              style={{ ...S.btnFill, height: 38, padding: '0 16px', flexShrink: 0 }}
            >
              Add · ${UPSELL_PRICE}
            </button>
          </div>
        )}


        </div>

        <div style={{ borderTop: `1px solid ${T.line}`, paddingTop: 20, marginTop: 16, flexShrink: 0 }}>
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
              <span style={{ color: T.soft }}>Promo ({appliedDiscount.code})</span>
              <span>−${codeDiscountAmount.toFixed(2)}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', margin: '14px 0 18px' }}>
            <span style={S.label}>Merchandise total</span>
            <span style={{ fontFamily: T.display, fontWeight: 300, fontSize: 24 }}>${discountedTotal.toFixed(2)}</span>
          </div>
          <Link
            href="/checkout"
            onClick={(e) => {
              if (cart.length === 0) { e.preventDefault(); return; }
              checkoutClickedRef.current = true;
              trackCart('checkout_click');
            }}
            style={{ ...S.btnFill, width: '100%', justifyContent: 'center', opacity: cart.length === 0 ? 0.4 : 1, textAlign: 'center' }}
          >
            {checkoutCtaVariant === 'continue' ? 'Continue to secure checkout →' : 'Secure Checkout'}
          </Link>
        </div>
      </aside>
    </>
  );
}

const qtyBtn = {
  width: 26, height: 26, border: `1px solid ${T.line}`, background: 'transparent',
  cursor: 'pointer', fontSize: 14, lineHeight: 1, color: '#15110D',
};

const itemImg = {
  width: 56, height: 56, flexShrink: 0, overflow: 'hidden',
  background: T.paper, border: `1px solid ${T.line}`,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};

const subscribeNote = { fontSize: 11, color: T.soft, marginTop: 3, letterSpacing: '0.02em' };



const summaryRow = { display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0' };
const upsellBox = { display: 'flex', alignItems: 'center', gap: 14, border: `1px solid ${T.line}`, padding: 12, marginTop: 16 };
const upsellImg = { width: 64, height: 64, flexShrink: 0, overflow: 'hidden', background: T.paper };
