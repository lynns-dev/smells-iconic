// Curated Smells Iconic production releases, not build starts or admin-only changes.
// Add only shopper-facing changes that plausibly affect conversion. Timestamp
// the verified live production release in UTC. Historical times are from READY
// builds assigned the canonical Smells Iconic domain. Keep rollback timestamps
// separate from the original release when one materially changes the experience.
export const STOREFRONT_CHANGES = [
  {
    "at": "2026-12-16T07:17:27.460Z",
    "label": "Automatic checkout discount removed; manual code fields in order summary and above Pay now"
  },
  {
    "at": "2026-12-13T01:10:27.327Z",
    "label": "Delivery name, billing address and Stripe cardholder fields updated"
  },
  {
    "at": "2026-12-12T21:52:17.484Z",
    "label": "Link removed from express checkout"
  },
  {
    "at": "2026-12-12T20:07:07.851Z",
    "label": "Delayed express wallets can still appear after checkout loads"
  },
  {
    "at": "2026-12-12T08:44:34.373Z",
    "label": "Mobile order total added above Pay now"
  },
  {
    "at": "2026-12-12T08:35:48.958Z",
    "label": "Second discount-code field added above Pay now"
  },
  {
    "at": "2026-12-12T08:22:48.786Z",
    "label": "Payment step loads card fields sooner and offers a retry"
  },
  {
    "at": "2026-12-12T07:05:31.111Z",
    "label": "Express checkout stabilized and payment setup starts from the cart"
  },
  {
    "at": "2026-12-11T19:03:07.127Z",
    "label": "Wallet loading sped up and Stripe appears while confirmation loads"
  },
  {
    "at": "2026-12-11T03:46:13.108Z",
    "label": "Free standard shipping on orders over $50"
  },
  {
    "at": "2026-12-10T23:42:05.806Z",
    "label": "Checkout preserves the best discount and accepts generic 15% or 20% codes"
  },
  {
    "at": "2026-12-10T22:49:39.757Z",
    "label": "JINGLE15 automatically applied in checkout"
  },
  {
    "at": "2026-12-10T02:56:42.159Z",
    "label": "Duplicate shipping box removed; delivery estimate kept"
  },
  {
    "at": "2026-12-10T00:59:44.624Z",
    "label": "Two-step checkout with express pay restored"
  },
  {
    "at": "2026-12-09T20:57:39.848Z",
    "label": "Shop Bestie live shopping help launched"
  },
  {
    "at": "2026-12-09T19:48:08.123Z",
    "label": "Destination-specific delivery estimates shown in checkout"
  },
  {
    "at": "2026-12-09T17:41:36.727Z",
    "label": "Eligible Stripe methods shown before entering an address"
  },
  {
    "at": "2026-12-09T16:55:08.711Z",
    "label": "JINGLE15 offer added to the storefront banner"
  },
  {
    "at": "2026-12-09T04:41:59.616Z",
    "label": "Express wallets restored above contact details"
  },
  {
    "at": "2026-12-08T17:40:25.198Z",
    "label": "Puerto Rico enabled as a domestic shipping destination"
  },
  {
    "at": "2026-12-08T16:46:23.775Z",
    "label": "Shopify-style one-page checkout went live"
  },
  {
    "at": "2026-12-08T06:45:57.985Z",
    "label": "Discount code and email fields removed from the cart"
  },
  {
    "at": "2026-12-08T06:24:25.946Z",
    "label": "Floating purchase bars removed; mobile Add to Bag widened"
  },
  {
    "at": "2026-12-07T20:12:36.147Z",
    "label": "Valid discount codes opened to all products"
  },
  {
    "at": "2026-12-07T00:04:49.467Z",
    "label": "Standard shipping set to a $5 flat rate"
  }
];
