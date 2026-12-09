// Display-only estimates for standard surface shipments. These are transit
// windows after handoff, not ship-by promises, arrival guarantees or rates.
// USPS Ground Advantage: surface/HAZMAT within contiguous US commonly 2–8
// business days; noncontiguous service starts at 10 days and can run longer.
// https://faq.usps.com/s/article/USPS-Ground-Advantage
const mainland = new Set('AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
const offshore = { AK: 'Alaska', HI: 'Hawaii', PR: 'Puerto Rico' };

export function checkoutDeliveryEstimate(address) {
  const zip = String(address?.zip || '').trim();
  const state = String(address?.state || '').trim().toUpperCase();
  if (!/^\d{5}(?:-\d{4})?$/.test(zip) || zip.startsWith('000')) return null;
  const shortZip = zip.slice(0, 5);
  const zipRegion = /^00[679]/.test(shortZip) ? 'PR' : /^99[5-9]/.test(shortZip) ? 'AK'
    : /^96[78]/.test(shortZip) && shortZip !== '96799' ? 'HI' : null;
  const city = typeof address?.city === 'string' ? address.city.trim() : '';
  if (zipRegion) {
    if (state !== zipRegion) return null;
    return { destination: offshore[zipRegion], short: '10 days or more after shipping', offshore: true };
  }
  if (!mainland.has(state) || !city || /^(00|969|96799)/.test(shortZip)) return null;
  return { destination: city + ', ' + state, short: '2–8 business days after shipping', offshore: false };
}
