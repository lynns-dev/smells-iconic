// Public endpoint checkout calls to validate a discount code. Deliberately
// doesn't expose the full code list (unlike a plain GET-all would) — only
// confirms whether the specific submitted code is valid.

import { isRecoveryCode } from '../../lib/checkoutRecoveryCode';
import { getRecoveryOffer } from '../../lib/checkoutRecoveryOffer';
import { getDiscounts } from '../../lib/discountsStore';
import { checkoutCodeFallback } from '../../lib/checkoutCodeFallback';
import { findPromo } from '../../lib/promos';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { code, allowCheckoutFallback } = req.body || {};
  if (typeof code !== 'string' || !code.trim()) {
    return res.status(400).json({ valid: false });
  }

  const fallback = () => {
    const offer = allowCheckoutFallback === true && checkoutCodeFallback(code);
    return res.status(200).json(offer ? { valid: true, ...offer, checkoutFallback: true } : { valid: false });
  };

  try {
    if (isRecoveryCode(code)) {
      const offer = await getRecoveryOffer(code);
      return offer
        ? res.status(200).json({ valid: true, code: offer.code, type: offer.type, value: offer.value })
        : fallback();
    }
    // Running time-boxed promos (lib/promos.js) win over the admin list.
    const promo = findPromo(code);
    if (promo) return res.status(200).json({ valid: true, code: promo.code, type: promo.type, value: promo.value });

    const discounts = await getDiscounts();
    const match = discounts.find((d) => d.code.toLowerCase() === code.trim().toLowerCase());
    if (!match) return fallback();
    return res.status(200).json({ valid: true, code: match.code, type: match.type, value: match.value });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
