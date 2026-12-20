// Server-side Stripe client for the "or pay another way" methods (Cash App
// Pay, Klarna, Afterpay, Affirm). Unlike QuickBooks, Stripe's secret key
// doesn't expire or need refreshing — no token store required.

import Stripe from 'stripe';

let stripe;

export function getStripe() {
  if (!stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set.');
    stripe = new Stripe(key, { apiVersion: '2024-06-20' });
  }
  return stripe;
}

let migration;
export function getMigrationStripe() {
  if (!migration) {
    if (!process.env.STRIPE_MIGRATION_SECRET_KEY) throw new Error('Stripe migration key not configured');
    migration = new Stripe(process.env.STRIPE_MIGRATION_SECRET_KEY, { apiVersion: '2024-06-20' });
  }
  return migration;
}

let verifiedMigrationAccount;
export async function useMigrationStripe() {
  if (process.env.STRIPE_MIGRATION_ENABLED !== 'true') return false;
  const mode = process.env.STRIPE_CHECKOUT_MODE === 'test' ? 'test' : 'live';
  if (!new RegExp('^(sk|rk)_' + mode + '_').test(process.env.STRIPE_MIGRATION_SECRET_KEY || '')
      || !process.env.NEXT_PUBLIC_STRIPE_MIGRATION_PUBLISHABLE_KEY?.startsWith('pk_' + mode + '_')
      || !process.env.STRIPE_MIGRATION_WEBHOOK_SECRET?.startsWith('whsec_')) {
    throw new Error('Stripe migration configuration incomplete');
  }
  const expected = process.env.STRIPE_MIGRATION_ACCOUNT_ID;
  if (!/^acct_[a-zA-Z0-9]+$/.test(expected || '')) throw new Error('Stripe migration account omitted');
  if (verifiedMigrationAccount !== expected) {
    const account = await getMigrationStripe().accounts.retrieve(null);
    if (account.id !== expected || (mode === 'live' && (!account.charges_enabled || !account.payouts_enabled))) {
      throw new Error('Stripe migration account is not ready');
    }
    verifiedMigrationAccount = expected;
  }
  return true;
}

const missing = error => error?.code === 'resource_missing' && error?.statusCode === 404;

async function findStripeResource(read) {
  const legacy = getStripe();
  try { return { stripe: legacy, resource: await read(legacy), migrated: false }; }
  catch (error) {
    // Never retry on auth errors, timeout, or an uncertain mutation.
    if (!missing(error) || !process.env.STRIPE_MIGRATION_SECRET_KEY) throw error;
    const stripe = getMigrationStripe();
    return { stripe, resource: await read(stripe), migrated: true };
  }
}

export async function findStripeCheckoutSession(id, params, options) {
  const found = await findStripeResource(stripe => stripe.checkout.sessions.retrieve(id, params, options));
  if (found.migrated && (found.resource.metadata?.stripeRoute !== 'migration' ||
      found.resource.metadata?.origin !== new URL(process.env.STRIPE_CHECKOUT_ORIGIN).origin)) {
    throw new Error('Stripe checkout belongs to another store');
  }
  return found;
}

export async function findStripePayment(id, options) {
  const found = await findStripeResource(stripe => stripe.paymentIntents.retrieve(id, {}, options));
  const origin = found.resource.metadata?.origin;
  const expected = new URL(process.env.STRIPE_CHECKOUT_ORIGIN).origin;
  if ((origin && origin !== expected) || (found.migrated && (!origin || found.resource.metadata?.stripeRoute !== 'migration'))) {
    throw new Error('Stripe payment belongs to another store');
  }
  return found;
}
