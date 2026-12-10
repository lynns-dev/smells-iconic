// Public endpoint checkout calls to validate a discount code. Deliberately
// doesn't expose the full code list (unlike a plain GET-all would) — only
// confirms whether the specific submitted code is valid.

import { isRecoveryCode } from '../../lib/checkoutRecoveryCode';
import { getRecoveryOffer } from '../../lib/checkoutRecoveryOffer';
import { getDiscounts } from '../../lib/discountsStore';
import { findPromo } from '../../lib/promos';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { code } = req.body || {};
  if (typeof code !== 'string' || !code.trim()) {
    return res.status(400).json({ valid: false });
  }

  try {
    if (isRecoveryCode(code)) {
      const offer = await getRecoveryOffer(code);
      return res.status(200).json(offer
        ? { valid: true, code: offer.code, type: offer.type, value: offer.value }
        : { valid: false });
    }
    // Running time-boxed promos (lib/promos.js) win over the admin list.
    const promo = findPromo(code);
    if (promo) return res.status(200).json({ valid: true, code: promo.code, type: promo.type, value: promo.value });

    const discounts = await getDiscounts();
    const match = discounts.find((d) => d.code.toLowerCase() === code.trim().toLowerCase());
    if (!match) return res.status(200).json({ valid: false });
    return res.status(200).json({ valid: true, code: match.code, type: match.type, value: match.value });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
