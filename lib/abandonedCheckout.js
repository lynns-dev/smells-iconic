import { issueRecoveryCode } from './checkoutRecoveryOffer';
import { RECOVERY_DELAYS_MS, recoveryEmail, recoveryReleaseTime, canSendRecoveryDiscount } from './checkoutRecoveryCopy';
import { getSettings } from './email/settingsStore';
import { getSubscribers as getMarketingSubscribers } from './email/subscribersStore';
import { stripeCheckoutEnabled } from './stripeCheckout';
import { findPromo } from './promos';
import { getCheckoutLayoutTest, checkoutLayoutVariant } from './email/checkoutLayoutTest';
// Abandoned-checkout email, sent through Resend ~30 minutes after a shopper
// stops interacting with checkout without ordering. Run every minute by
// pages/api/cron/abandoned-checkout.js (vercel.json).
//
// "Left checkout" is the subscriber record's lastCheckoutAt (lib/
// subscribersStore.js), which checkout bumps on every edit, every couple of
// minutes while the tab is open, and once more when the tab is hidden or
// closed (pages/checkout.jsx's saveContact). So it's ~the moment they left.
//
// Who gets it: an email address, marketing consent (the "Email me with news
// and offers" box), a cart, no order since that checkout, and no reminder for
// this same checkout or in the last day. Checkouts older than MAX_AGE_MS are
// never emailed, so switching this on doesn't mail every old abandoned cart.

import crypto, { randomUUID } from 'crypto';
import { getProductById } from './products';
import { getSubscriber, getSubscribers, markAbandonedEmailSent, claimOnce } from './subscribersStore';
import { getOrders, dateKeysForRange } from './analyticsStore';
import { bumpFlowStat, openPixelTag, appendBeforeBodyClose } from './email/flowStats';

export const DELAY_MS = 30 * 60 * 1000;
const MAX_AGE_MS = 3 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CHECKOUT_DELAYS_MS = [DELAY_MS, 24 * HOUR_MS, 48 * HOUR_MS];
export const CHECKOUT_SUBJECTS = [
  'You left something behind',
  'Questions about your Smells Iconic order?',
  'Still deciding on your scent?',
];
const MIN_GAP_MS = 24 * 60 * 60 * 1000;

const INK = '#15110D';
const SOFT = '#7A6E66';
const CREAM = '#FBF5F1';
const LINE = '#E8DCD4';

export function siteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://smellsiconic.com').replace(/\/$/, '');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Unsubscribe links are signed with CRON_SECRET so nobody can unsubscribe
// someone else by guessing their key. Changing CRON_SECRET invalidates links
// in emails already sent.
export function unsubscribeToken(key) {
  return crypto.createHmac('sha256', process.env.CRON_SECRET || '').update(`unsubscribe:${key}`).digest('hex').slice(0, 32);
}

export function verifyUnsubscribeToken(key, token) {
  if (!process.env.CRON_SECRET || typeof key !== 'string' || typeof token !== 'string') return false;
  const expected = Buffer.from(unsubscribeToken(key));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function unsubscribeUrl(key) {
  return `${siteUrl()}/api/unsubscribe?k=${encodeURIComponent(key)}&t=${unsubscribeToken(key)}`;
}

// Opens checkout with this cart already in the bag (lib/useCart.js reads
// ?restore=), so the link works on a different device or browser too.
function restoreUrl(cart) {
  const restore = cart.map((i) => `${i.id}:${i.quantity}`).join(',');
  return `${siteUrl()}/checkout?restore=${encodeURIComponent(restore)}&utm_source=email&utm_medium=email&utm_campaign=abandoned_checkout`;
}

// Click + open tracking (lib/email/flowStats.js, flowId 'abandoned_checkout').
// The button goes through /api/email/click, which only ever redirects to a
// path on this site, so the per-shopper ?restore= link survives intact.
function trackedLink(link, sendId, test = null, step = 0) {
  if (!sendId) return link;
  const u = new URL(link);
  return `${siteUrl()}/api/email/click?f=abandoned_checkout&st=${step}&s=${sendId}&u=${encodeURIComponent(u.pathname + u.search)}${test ? `&t=${encodeURIComponent(test.testId)}&v=${test.variant}` : ''}`;
}

// sendId: pass one for real sends so clicks/opens are counted; tests omit it.
export function renderAbandonedEmail({ key, name, cart, sendId = null, variant = 'a', test = null, testType = 'layout', step = 0 }) {
  const firstName = String(name || '').trim().split(/\s+/)[0];
  const items = cart.map((item) => {
    const product = getProductById(item.id);
    const image = product?.images?.find((src) => !src.endsWith('.svg'));
    // Today's catalog price — what the restored checkout will actually charge.
    const line = (product?.price ?? (Number(item.price) || 0)) * (Number(item.quantity) || 1);
    return { name: product?.name || item.name, size: product?.size || '', quantity: Number(item.quantity) || 1, line, image: image ? `${siteUrl()}${image}` : null };
  });
  const total = items.reduce((t, i) => t + i.line, 0);
  const link = restoreUrl(cart);
  const buttonLink = trackedLink(link, sendId, test, step);
  const unsub = unsubscribeUrl(key);

  const rows = items.map((i) => `
          <tr>
            <td width="72" style="padding:14px 0;border-bottom:1px solid ${LINE};vertical-align:top;">
              ${i.image ? `<img src="${escapeHtml(i.image)}" width="64" height="64" alt="${escapeHtml(i.name)}" style="display:block;width:64px;height:64px;object-fit:cover;border:1px solid ${LINE};" />` : ''}
            </td>
            <td style="padding:14px 12px;border-bottom:1px solid ${LINE};vertical-align:top;font-size:15px;color:${INK};">
              <div style="font-weight:600;">${escapeHtml(i.name)}${i.quantity > 1 ? ` × ${i.quantity}` : ''}</div>
              ${i.size ? `<div style="font-size:13px;color:${SOFT};margin-top:2px;">${escapeHtml(i.size)}</div>` : ''}
            </td>
            <td align="right" style="padding:14px 0;border-bottom:1px solid ${LINE};vertical-align:top;font-size:15px;color:${INK};">$${i.line.toFixed(2)}</td>
          </tr>`).join('');

  const offer = testType === 'offer' && variant === 'b' ? (findPromo('Cyber Monday') || findPromo('BLACKFRIDAY20')) : null;
  const offerCopy = offer ? `Take ${offer.value}% off with code ${offer.code}. Enter it at checkout. One code per order; cannot be combined with another code. Valid while the ${offer.code === 'Cyber Monday' ? 'Cyber Monday' : 'Black Friday'} sale is active.` : '';
  const messageB = testType === 'message' && variant === 'b';
  const subject = step ? CHECKOUT_SUBJECTS[step] : testType === 'subject' && variant === 'b' ? 'Still thinking about your scent?' : 'You left something behind';
  const headline = step === 1 ? 'A quick note before you check out.' : step === 2 ? 'Want a second opinion on your scent?' : messageB ? 'Your next signature scent is still here.' : `${firstName ? `${firstName}, your` : 'Your'} cart is waiting.`;
  const bodyCopy = step === 1 ? 'Standard shipping is free on orders over $50 before discount codes and tax, or $5 otherwise. If you have a question about delivery or something at checkout, reply and we can help.' : step === 2 ? 'If scent, shipping, or payment is holding you up, reply and we can help you decide. Your checkout link is below.' : messageB ? 'Still deciding? Revisit your fragrance picks and find the scent that feels like you. Your saved cart is ready when you are.' : 'You were so close. We saved everything for you — pick up right where you left off.';
  const ctaLabel = step ? 'Return to checkout' : messageB ? 'See my saved cart' : 'Finish checking out';
  const pixel = sendId ? openPixelTag(`${siteUrl()}/api/email/open?f=abandoned_checkout&st=${step}&s=${sendId}${test ? `&t=${encodeURIComponent(test.testId)}&v=${test.variant}` : ''}`) : '';
  let html = appendBeforeBodyClose(`<!doctype html>
<html><body style="margin:0;padding:0;background:${CREAM};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid ${LINE};font-family:Helvetica,Arial,sans-serif;">
        <tr><td align="center" style="padding:28px 24px;border-bottom:1px solid ${LINE};font-size:22px;font-weight:900;letter-spacing:0.02em;color:${INK};">SMELLS — ICONIC</td></tr>
        <tr><td style="padding:28px 24px 8px;">
          <p style="margin:0 0 8px;font-size:22px;font-weight:700;color:${INK};">${escapeHtml(headline)}</p>
          <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:${SOFT};">${escapeHtml(bodyCopy)}</p>
          ${offerCopy ? `<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:${INK};font-weight:600;">${escapeHtml(offerCopy)}</p>` : ''}
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}
            <tr>
              <td></td>
              <td style="padding:14px 12px 0;font-size:15px;font-weight:700;color:${INK};">Subtotal</td>
              <td align="right" style="padding:14px 0 0;font-size:15px;font-weight:700;color:${INK};">$${total.toFixed(2)}</td>
            </tr>
          </table>
        </td></tr>
        <tr><td align="center" style="padding:24px 24px 32px;">
          <a href="${escapeHtml(buttonLink)}" style="display:inline-block;background:${INK};color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:700;padding:16px 36px;border-radius:14px;">${escapeHtml(ctaLabel)}</a>
          <p style="margin:16px 0 0;font-size:13px;color:${SOFT};">Fast shipping · 45-day money-back guarantee</p>
        </td></tr>
      </table>
      <p style="max-width:520px;margin:18px auto 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:${SOFT};text-align:center;">
        You're getting this because you started a checkout at smellsiconic.com and agreed to emails.
        <a href="${escapeHtml(unsub)}" style="color:${SOFT};">Unsubscribe</a>
      </p>
    </td></tr>
  </table>
</body></html>`, pixel);
  if (testType === 'layout' && variant === 'b') {
    // Layout-only: move the same button ahead of the cart and enlarge its tap area.
    const cta = html.match(/<a href="[^"]*" style="display:inline-block;background:[\s\S]*?>Finish checking out<\/a>/)?.[0];
    if (cta) html = html.replace(cta, '').replace('<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + rows,
      `<div style="margin:18px 0;">${cta.replace('display:inline-block;', 'display:block;text-align:center;min-height:24px;line-height:24px;')}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">` + rows);
  }
  const text = [
    headline,
    '',
    bodyCopy,
    ...(offerCopy ? ['',offerCopy] : []),
    '',
    ...items.map((i) => `${i.name}${i.quantity > 1 ? ` x ${i.quantity}` : ''} — $${i.line.toFixed(2)}`),
    `Subtotal: $${total.toFixed(2)}`,
    '',
    `${ctaLabel}: ${buttonLink}`,
    '',
    `Unsubscribe: ${unsub}`,
  ].join('\n');
  return { subject, html, text, unsub };
}

export async function sendViaResend({ to, subject, html, text, unsub, idempotencyKey }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is not set.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Smells Iconic <hello@smellsiconic.com>',
      to: [to],
      reply_to: process.env.RESEND_REPLY_TO || 'hello@smellsiconic.com',
      subject,
      ...(html ? { html } : {}),
      text,
      headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Resend returned ${res.status}.`);
  return data.id;
}

// Why someone isn't due (or null when they are).
export function skipReason(s, now, lastOrderByEmail) {
  if (!s.email) return 'no email';
  if (!s.consent) return 'no consent';
  if (!s.lastCheckoutAt || !s.cart?.length) return 'no checkout';
  const checkoutAt = Date.parse(s.lastCheckoutAt);
  if (!Number.isFinite(checkoutAt)) return 'no checkout';
  if (now - checkoutAt < DELAY_MS) return 'too soon';
  if (now - checkoutAt > MAX_AGE_MS) return 'too old';
  const ordered = [s.lastOrderAt, lastOrderByEmail.get(s.email)].filter(Boolean).map(Date.parse);
  // An order up to an hour before the last checkout save still counts — a
  // tab-close save can land just after the order went through.
  if (ordered.some((t) => t >= checkoutAt - 60 * 60 * 1000)) return 'ordered';
  if (s.abandonedEmailFor === s.lastCheckoutAt) return 'already sent';
  if (s.abandonedEmailSentAt && now - Date.parse(s.abandonedEmailSentAt) < MIN_GAP_MS) return 'sent recently';
  return null;
}

export function dueCheckoutStep(sub, now, lastOrderByEmail, newFlow = false) {
  if (sub.unsubscribedAt) return -1;
  const delays = newFlow ? RECOVERY_DELAYS_MS : CHECKOUT_DELAYS_MS;
  const state = sub.checkoutRecovery;
  if (!state || state.checkoutAt !== sub.lastCheckoutAt) {
    return skipReason(sub, now, lastOrderByEmail) ? -1 : 0;
  }
  const index = state.step + 1;
  if (!sub.email || !sub.consent || !sub.cart?.length || index >= delays.length) return -1;
  const checkoutAt = Date.parse(sub.lastCheckoutAt);
  if (!Number.isFinite(checkoutAt) || !Number.isFinite(Date.parse(state.sentAt)) || now - checkoutAt > delays[index] + MAX_AGE_MS) return -1;
  const lastOrders = [sub.lastOrderAt, lastOrderByEmail.get(sub.email)].filter(Boolean).map(Date.parse);
  if (lastOrders.some((t) => t >= checkoutAt - HOUR_MS)) return -1;
  const dueAt = Math.max(
    checkoutAt + delays[index],
    Date.parse(state.sentAt) + delays[index] - delays[index - 1]
  );
  return now >= dueAt ? index : -1;
}

export async function runAbandonedCheckoutEmails() {
  const now = Date.now();
  const [subscribers, orders] = await Promise.all([
    getSubscribers(),
    Promise.all(dateKeysForRange('7d').slice(0, 4).map((k) => getOrders(k))).then((d) => d.flat()),
  ]);
  const lastOrderByEmail = new Map();
  for (const o of orders) {
    const e = String(o.email || '').trim().toLowerCase();
    if (e && (!lastOrderByEmail.has(e) || o.createdAt > lastOrderByEmail.get(e))) lastOrderByEmail.set(e, o.createdAt);
  }

  const goLive = recoveryReleaseTime();
  const newFlow = s => goLive !== null && Date.parse(s.lastCheckoutAt) >= goLive;
  const hasNewCheckouts = subscribers.some(newFlow);
  const [layoutTest, settings, marketing] = await Promise.all([
    getCheckoutLayoutTest(),
    hasNewCheckouts ? getSettings() : null,
    hasNewCheckouts ? getMarketingSubscribers({ strict: true }) : [],
  ]);
  const suppressed = new Set(marketing.filter(s => ['unsubscribed', 'suppressed', 'pending'].includes(s.status)).map(s => s.email));
  const paidSinceStart = new Map(marketing.filter(s => s.lastPurchaseAt).map(s => [s.email, new Date(s.lastPurchaseAt).getTime()]));
  const cartRestorable = cart => cart?.length && cart.every(item => {
    const product = getProductById(item.id);
    return product && !product.archived && Number.isInteger(item.quantity)
      && item.quantity > 0 && item.quantity <= 20 && Number(item.price) >= product.price;
  });
  const isIneligible = sub => suppressed.has(sub.email) || !canSendRecoveryDiscount(sub)
    || !cartRestorable(sub.cart) || paidSinceStart.get(sub.email) >= Date.parse(sub.lastCheckoutAt) - HOUR_MS;
  const readyForDiscount = stripeCheckoutEnabled()
    && process.env.STRIPE_CHECKOUT_MODE !== 'test'
    && Boolean(settings?.physicalAddress?.trim());
  const result = { due: 0, sent: 0, failed: [] };
  for (const s of subscribers) {
    const discounted = newFlow(s);
    if (discounted && (!readyForDiscount || isIneligible(s))) continue;
    const step = dueCheckoutStep(s, now, lastOrderByEmail, discounted);
    if (step < 0) continue;
    result.due += 1;
    if (!(await claimOnce(`abandoned_email_lock:${s.key}:${s.lastCheckoutAt}${step ? ':' + step : ''}`, 5 * 60))) continue;
    try {
      const current = await getSubscriber(s.key);
      if (!current || current.lastCheckoutAt !== s.lastCheckoutAt || dueCheckoutStep(current, now, lastOrderByEmail, discounted) !== step) continue;
      if (discounted && isIneligible(current)) continue;
      // Read both opt-out sources again immediately before each new send.
      let latest = null;
      if (discounted) {
        latest = (await getMarketingSubscribers({ strict: true })).find(s => s.email === current.email);
        if (latest && (latest.status !== 'subscribed' ||
            new Date(latest.lastPurchaseAt || 0).getTime() >= Date.parse(current.lastCheckoutAt) - HOUR_MS)) continue;
      }
      const variant = !discounted && step === 0 ? checkoutLayoutVariant(layoutTest, current.email) : 'a';
      const test = !discounted && step === 0 && layoutTest.enabled ? { testId: layoutTest.testId, variant } : null;
      const sendId = discounted
        ? crypto.createHmac('sha256', process.env.CRON_SECRET).update(JSON.stringify(['si-recovery-send', current.key, current.lastCheckoutAt, step])).digest('hex').slice(0, 32)
        : randomUUID();
      const email = discounted ? recoveryEmail({
        code: await issueRecoveryCode({ email: current.email, checkoutAt: current.lastCheckoutAt }),
        step, link: trackedLink(`${restoreUrl(current.cart)}&utm_content=recovery_text_${step + 1}`, sendId, null, step),
        unsub: latest?.unsubToken
          ? `${siteUrl()}/api/email/unsubscribe?token=${encodeURIComponent(latest.unsubToken)}`
          : unsubscribeUrl(current.key),
        physicalAddress: settings.physicalAddress,
      }) : renderAbandonedEmail({ key: current.key, name: current.name, cart: current.cart, sendId, variant, test, testType: layoutTest.type || 'layout', step });
      await sendViaResend({ to: current.email, ...email, idempotencyKey: `abandoned/${current.key}/${current.lastCheckoutAt}${step ? '/' + step : ''}`.slice(0, 256) });
      await markAbandonedEmailSent(current.key, current.lastCheckoutAt, email.subject, 'Abandoned checkout', step);
      await bumpFlowStat('abandoned_checkout', step, 'sent', test).catch((err) => console.error('Abandoned stats:', err.message));
      result.sent += 1;
    } catch (err) {
      console.error('Abandoned-checkout email failed', { step, discounted });
      result.failed.push({ step, discounted });
    }
  }
  return result;
}
