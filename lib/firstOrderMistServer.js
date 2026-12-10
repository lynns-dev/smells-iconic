import { checkoutEmail, hasMistOffer, mistTreatment } from './firstOrderMist';
import { getSubscriber } from './subscribersStore';

export async function qualifiesForFirstOrderMist({ items, email, experiments }) {
  const normalized = checkoutEmail(email);
  if (!normalized || !hasMistOffer(items) || !mistTreatment(experiments)) return false;
  // The store's customer record persists beyond the 45-day order dashboard.
  const customer = await getSubscriber(normalized);
  return !customer?.lastOrderAt && !customer?.sources?.includes('order');
}
