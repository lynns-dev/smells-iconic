export const isPuertoRicoZip = value => /^00[679]\d{2}(?:-\d{4})?$/.test(String(value || '').trim());
export const isPuertoRicoRegion = value => /^(PR|US-PR|PUERTO RICO)$/i.test(String(value || '').trim());
export const isPuertoRicoAddress = address => isPuertoRicoRegion(address?.state) || isPuertoRicoZip(address?.zip);

export function puertoRicoShippingAddressError(address) {
  if (!isPuertoRicoAddress(address)) return '';
  if (!isPuertoRicoRegion(address?.state) || !isPuertoRicoZip(address?.zip)) {
    return 'For Puerto Rico delivery, choose Puerto Rico as the state and enter a Puerto Rico ZIP code.';
  }
  return '';
}
