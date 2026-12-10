export const RECOVERY_DELAYS_MS = [30 * 60_000, 6 * 3600_000, 24 * 3600_000];

const copy = [
  ['Take 15% off your Smells Iconic order',
    code => `Here’s 15% off what you picked. Enter ${code} at checkout to finish your order:`],
  ['15% off, mist or perfume',
    code => `Go with the body mist for a lighter, all-over spritz or the perfume for a more concentrated scent. Either way, use ${code} for 15% off at checkout.`],
  ['One last reminder: 15% off your order',
    code => `Still thinking about the scent you picked? Use ${code} for 15% off when you finish checkout.`],
];

export function recoveryEmail({ code, step, link, unsub, physicalAddress }) {
  const [subject, body] = copy[step] || [];
  if (!subject || !code || !link || !unsub || !physicalAddress?.trim()) {
    throw new Error('Checkout recovery email is not ready.');
  }
  return {
    subject,
    text: ['Hey,', body(code), link, 'Smells Iconic', physicalAddress.trim(), `Unsubscribe: ${unsub}`].join('\n\n'),
    unsub,
  };
}

export function recoveryReleaseTime(env = process.env) {
  const date = Date.parse(env.SI_CHECKOUT_RECOVERY_START_AT || '');
  return env.NEXT_PUBLIC_SI_CHECKOUT_RECOVERY === 'true' && Number.isFinite(date) ? date : null;
}

// Only verified new checkouts. Never rush older sequences, or send a link
// that cannot carry forward a known in-cart promotion or split-test price.
export function canSendRecoveryDiscount(sub) {
  return sub.checkoutRecoveryPermission === true && !sub.unsubscribedAt && !sub.checkoutRecoveryConflictingOffer;
}
