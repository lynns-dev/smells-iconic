# Smells Iconic checkout recovery rollout

The dedicated abandoned-checkout cron remains the only automatic sender of this
sequence. The opt-in flow sends text at 30 minutes, 6 hours, and 24 hours from
new abandoned checkouts, following the same active-checkout, purchase,
suppression, and retry protections. It never restarts older journeys.
Each email has one saved-cart link and the same private single-use 15% code per
journey. The code is entered in the existing discount field, does not discount
shipping, and cannot stack with another promotion. The existing retail-price
and first-order Daddy pricing paths are left alone. The new sequence does
not email checkouts with a known existing discount or add-on price, which a
fresh-browser cart restore cannot promise to preserve.
 
Deployment is inert for the new journey until both
`NEXT_PUBLIC_SI_CHECKOUT_RECOVERY=true` and an ISO
`SI_CHECKOUT_RECOVERY_START_AT` are set. Before enabling in production:

1. Confirm the current business mailing footer in Admin > Email > Settings.
   Do not use an outdated or personal address without authorization.
2. Verify the preview with testing storage and payment credentials, including a
   fresh-browser saved-cart restore, payment total for card and wallet, and a
   complete mock or test-mode redemption. Do not send to customers during QA.
3. Set the production start time after verification, then verify the published
   deployment and check aggregate sends/errors without exposing shopper data.
   Preserve the same sender settings and respect existing opt-outs.
 
To pause new sends without invalidating issued codes, unset the start time
or disable the switch and redeploy. Preserve the redemption code path while
previous offers are valid. Existing legacy email behavior is not changed
by a release with the switch off.
 
Tests: `node tests/checkout-recovery.mjs` uses synthetic shoppers and
in-memory payment and offer records. No email or payment leaves the fixture.
