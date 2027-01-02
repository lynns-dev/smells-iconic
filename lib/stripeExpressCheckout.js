export const EXPRESS_COUNTRIES = ['US', 'PR'];

const states = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR'.split(' '));
const str = value => typeof value === 'string' ? value.trim() : '';
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function walletShipping(details, phone) {
  const address = details?.address;
  const country = str(address?.country).toUpperCase();
  let state = str(address?.state).toUpperCase();
  if (state === 'US-PR' || state === 'PUERTO RICO' || (country === 'PR' && !state)) state = 'PR';
  const zip = str(address?.postal_code);
  const name = str(details?.name);
  const line1 = str(address?.line1);
  const city = str(address?.city);
  if (!EXPRESS_COUNTRIES.includes(country) || !states.has(state) || !/^\d{5}(?:-\d{4})?$/.test(zip) || !name || !line1 || !city) return null;
  if ((country === 'PR' && state !== 'PR') || (state === 'PR') !== /^00[679]\d{2}(?:-\d{4})?$/.test(zip)) return null;
  return { name, address: line1, apt: str(address.line2), city, state, zip, country, phone: str(phone), method: null };
}

// Redirect providers can collect the address in their own payment window.
// If a wallet does provide an address, always enforce our delivery rules.
// Fulfillment still requires Stripe's complete verified delivery details.
const redirectWallets = new Set(['amazon_pay', 'paypal', 'klarna']);
export function canConfirmWalletShipping(event) {
  if (event?.shippingAddress) return Boolean(walletShipping(event.shippingAddress, event.billingDetails?.phone));
  return redirectWallets.has(event?.expressPaymentType);
}

export function walletOrderContact(session) {
  const customer = session.customer_details;
  const email = str(customer?.email || session.customer_email);
  const shipping = walletShipping(session.collected_information?.shipping_details || session.shipping_details, customer?.phone);
  if (!emailPattern.test(email) || !shipping) throw new Error('Wallet checkout is missing verified delivery contact.');
  return { email, shipping };
}

export function walletSessionFields(quote) {
  const shipping = Math.round(quote.shipping * 100);
  const itemAmount = Math.round(quote.total * 100) - shipping;
  if (!Number.isSafeInteger(shipping) || shipping < 0 || !Number.isSafeInteger(itemAmount) || itemAmount <= 0) {
    throw new Error('The order does not support express checkout.');
  }
  return {
    shipping_address_collection: { allowed_countries: [...EXPRESS_COUNTRIES] },
    shipping_options: [{ shipping_rate_data: { display_name: shipping === 0 ? 'Free standard shipping' : 'Standard shipping', type: 'fixed_amount', fixed_amount: { currency: 'usd', amount: shipping } } }],
    // Keep phone optional even for express and shared wallet/card sessions.
    // We still preserve a provider-supplied phone in walletOrderContact.
    phone_number_collection: { enabled: false },
    line_items: [{ price_data: { currency: 'usd', unit_amount: itemAmount, product_data: { name: 'Your order', description: quote.items.map(i => `${i.quantity} × ${i.name}`).join(', ').slice(0, 500) } }, quantity: 1 }],
  };
}

// In Checkout Elements, an offered rate and a selected rate are separate.
// If Stripe hasn't selected the one standard rate yet, select it explicitly
// before confirming a discounted order. Fail closed for any other difference.
export async function firstOrderStripeTotalMatches(actions, amount) {
  const expected = Math.round(amount * 100);
  const current = actions.getSession();
  const correct = session => session?.currency?.toLowerCase() === 'usd' && session.total?.total?.minorUnitsAmount === expected;
  if (correct(current)) return true;
  const candidate = current.shippingOptions?.length === 1 ? current.shippingOptions[0] : null;
  const total = current.total?.total?.minorUnitsAmount;
  if (current.shipping || current.currency?.toLowerCase() !== 'usd' || !candidate?.id ||
      candidate.currency?.toLowerCase() !== 'usd' || !Number.isSafeInteger(total) ||
      total + candidate.minorUnitsAmount !== expected) return false;
  await actions.updateShippingOption(candidate.id);
  return correct(actions.getSession());
}
