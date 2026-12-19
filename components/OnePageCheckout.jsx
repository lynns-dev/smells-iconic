import React from 'react';
import Link from 'next/link';
import { T } from '../lib/theme';

export default function OnePageCheckout({ summary, total, savingsLabel, children }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="one-checkout">
      <header className="one-checkout-header">
        <Link href="/" aria-label="Smells Iconic home">
          <span className="one-checkout-wordmark">SMELLS — ICONIC</span>
        </Link>
        <Link href="/" aria-label="Return to shop" className="one-checkout-bag">
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
            <path d="M5 8h14l1 13H4L5 8zM9 9V6a3 3 0 1 1 6 0v3" />
          </svg>
        </Link>
      </header>
      <main className="one-checkout-grid">
        <aside className="one-checkout-summary" aria-label="Order summary">
          <button type="button" className="one-checkout-summary-toggle" aria-expanded={open} aria-controls="one-checkout-summary-items" onClick={() => setOpen(!open)}>
            <span>{open ? 'Hide' : 'Show'} order summary <span aria-hidden="true">{open ? '⌃' : '⌄'}</span></span><strong>${total.toFixed(2)}</strong>
          </button>
          {savingsLabel && <p className="one-checkout-mobile-savings" aria-live="polite">{savingsLabel}</p>}
          <div id="one-checkout-summary-items" className={'one-checkout-summary-items' + (open ? ' expanded' : '')}>{summary}</div>
        </aside>
        <div className="one-checkout-form">{children}
          <nav aria-label="Store policies" className="one-checkout-policies">
            <Link href="/returns">Refund policy</Link><Link href="/shipping">Shipping policy</Link>
            <Link href="/privacy">Privacy policy</Link><Link href="/terms">Terms of service</Link>
          </nav>
        </div>
      </main>
      <style jsx global>{`
        /* Local to checkout: override older inline muted/accent colors, but
           leave the white labels on dark Continue/Pay buttons and the
           provider's branded wallet frames alone. */
        .one-checkout :where(header, main) :where(h1, h2, h3, h4, p, div, span, label, a, small, strong, em, li, dt, dd, input, select, textarea, button:not([type="submit"])) {
          color: #000 !important;
        }
        .one-checkout :where(input, textarea)::placeholder {
          color: #000;
          opacity: 1;
        }
      `}</style>
      <style jsx>{`
        .one-checkout { --checkout-line: #d9d9d9; --checkout-text: #000; color: var(--checkout-text); background: #fff; font: 15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; min-height: 100vh; }
        .one-checkout-header { height: 82px; display: flex; justify-content: space-between; align-items: center; padding: 0 max(24px, calc((100% - 1040px)/2)); border-bottom: 1px solid var(--checkout-line); }
        .one-checkout-header :global(a) { color: inherit; text-decoration: none; }
        .one-checkout-wordmark { font-family: ${T.display}; font-size: 26px; color: ${T.ink}; }
        .one-checkout-header :global(.one-checkout-bag) { color: inherit; display: flex; padding: 8px; }
        .one-checkout-grid { min-height: calc(100vh - 82px); display: grid; grid-template-columns: 1.12fr 1fr; grid-template-areas: "form summary"; }
        .one-checkout-form { grid-area: form; min-width: 0; box-sizing: border-box; justify-self: end; width: min(100%, 620px); padding: 32px clamp(24px, 4vw, 48px); }
        .one-checkout-summary { grid-area: summary; min-width: 0; box-sizing: border-box; background: #f5f5f5; border-left: 1px solid var(--checkout-line); padding: 32px clamp(24px, 4vw, 48px); }
        .one-checkout-summary-items { max-width: 460px; position: sticky; top: 24px; }
        .one-checkout-summary-items > :global(div) { border: 0 !important; background: transparent !important; padding: 0 !important; }
        .one-checkout-summary-toggle, .one-checkout-mobile-savings { display: none; }
        .one-checkout-form :global(.checkout-pay-total) { display: none; }
        .one-checkout-policies { display: flex; gap: 12px 16px; flex-wrap: wrap; border-top: 1px solid var(--checkout-line); margin-top: 24px; padding-top: 16px; font-size: 12px; }
        .one-checkout-policies :global(a) { text-decoration: underline; color: inherit; }
        .one-checkout-form :global(.row-2) { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
        .one-checkout-form :global(.row-3) { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 8px; }
        .one-checkout-form :global(input:focus-visible), .one-checkout-form :global(select:focus-visible) { outline: 2px solid #161616 !important; outline-offset: -2px; }
        @media (max-width: 760px) {
          .one-checkout-header { height: 65px; padding: 0 19px; }
          .one-checkout-wordmark { font-size: 18px; }
          .one-checkout-grid { min-height: 0; grid-template-columns: minmax(0,1fr); grid-template-areas: "summary" "form"; }
          .one-checkout-form { width: 100%; padding: 24px 16px 32px; }
          .one-checkout-form :global(.checkout-pay-total) {
            display: flex; justify-content: space-between; align-items: baseline; gap: 12px;
            margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--checkout-line);
            font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums;
          }
          .one-checkout-form :global(.checkout-pay-total strong) { font-size: 20px; white-space: nowrap; }
          .one-checkout-summary { border-left: 0; border-bottom: 1px solid var(--checkout-line); padding: 0; }
          .one-checkout-summary-toggle { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px; min-height: 48px; border: 0; background: transparent; color: inherit; text-align: left; font-family: ${T.sans}; font-size: 18px; font-weight: 700; line-height: 24px; cursor: pointer; }
          .one-checkout-mobile-savings { display: block; margin: -3px 16px 12px; font-size: 12px; line-height: 1.35; }
          .one-checkout-summary-items { display: none; position: static; padding: 0 16px 24px; max-width: none; }
          .one-checkout-summary-items.expanded { display: block; }
        }
      `}</style>
    </div>
  );
}
