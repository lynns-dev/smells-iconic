export const AUTOMATIC_CHECKOUT_CODE = 'JINGLE15';

const MAX_AGE_MS = 15_000;
const VALIDATION_TIMEOUT_MS = 1_800;
let warmed;

// Only the storefront's public automatic code is warmed. This does not
// associate a cart or contact, apply the coupon, or create a payment session.
export function automaticCheckoutDiscount() {
  const now = Date.now();
  if (warmed && now - warmed.started < MAX_AGE_MS) return warmed.result;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VALIDATION_TIMEOUT_MS);
  const entry = { started: now };
  entry.result = (async () => {
    try {
      const response = await fetch('/api/validate-discount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: AUTOMATIC_CHECKOUT_CODE }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Coupon validation did not complete.');
      return await response.json();
    } catch {
      if (warmed === entry) warmed = undefined;
      return { valid: false, error: true };
    } finally {
      clearTimeout(timer);
    }
  })();
  warmed = entry;
  return entry.result;
}
