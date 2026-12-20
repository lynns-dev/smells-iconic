import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile('lib/stripeServer.js', 'utf8');
const env = { STRIPE_SECRET_KEY: 'sk_live_legacy_fixture', STRIPE_CHECKOUT_ORIGIN: 'https://store.example.test' };
const missing = () => Object.assign(new Error('not found'), { code: 'resource_missing', statusCode: 404 });
const calls = [];
let active = true;
const fixture = { stripeRoute: 'migration', origin: env.STRIPE_CHECKOUT_ORIGIN };
class MockStripe {
  constructor(key) {
    const migrated = key.endsWith('_migration_fixture');
    this.accounts = { retrieve: async () => ({id: migrated ? 'acct_destination' : 'acct_legacy', charges_enabled:active, payouts_enabled:active}) };
    const read = async id => {
      calls.push([migrated, id]);
      if (!migrated && id.endsWith('_network')) throw new Error('network timeout');
      if (migrated !== !id.endsWith('_legacy')) throw missing();
      return { id, metadata: migrated ? { ...fixture, ...(id.endsWith('_foreign') ? { origin: 'https://other.example.test' } : {}) } : {} };
    };
    this.checkout = { sessions: { retrieve: read } };
    this.paymentIntents = { retrieve: read };
  }
}
const sourceContext = vm.createContext({ process: { env }, URL });
const m = new vm.SourceTextModule(source, { context:sourceContext });
const stripe = new vm.SyntheticModule(['default'], function(){this.setExport('default', MockStripe);}, {context:sourceContext});
await m.link(()=>stripe);
await m.evaluate();
const api = m.namespace;
assert.equal(await api.useMigrationStripe(), false);
assert.equal((await api.findStripeCheckoutSession('cs_legacy')).migrated, false);
await assert.rejects(api.findStripeCheckoutSession('cs_new'), /not found/);
env.STRIPE_MIGRATION_ENABLED = 'true';
await assert.rejects(api.useMigrationStripe(), /configuration incomplete/);
Object.assign(env, { STRIPE_MIGRATION_SECRET_KEY:'sk_live_migration_fixture', NEXT_PUBLIC_STRIPE_MIGRATION_PUBLISHABLE_KEY:'pk_live_fixture', STRIPE_MIGRATION_WEBHOOK_SECRET:'whsec_fixture', STRIPE_MIGRATION_ACCOUNT_ID:'acct_wrong' });
await assert.rejects(api.useMigrationStripe(), /account is not ready/);
env.STRIPE_MIGRATION_ACCOUNT_ID = 'acct_destination';
active = false;
await assert.rejects(api.useMigrationStripe(), /account is not ready/);
active = true;
assert.equal(await api.useMigrationStripe(), true);
assert.equal((await api.findStripeCheckoutSession('cs_new')).migrated, true);
assert.equal((await api.findStripePayment('pi_new')).migrated, true);
await assert.rejects(api.findStripeCheckoutSession('cs_foreign'), /another store/);
await assert.rejects(api.findStripePayment('pi_foreign'), /another store/);
await assert.rejects(api.findStripePayment('pi_network'), /network timeout/);
assert.deepEqual(calls.filter(([,id])=>id === 'pi_network'), [[false,'pi_network']]);
env.STRIPE_MIGRATION_ENABLED = 'false';
assert.equal(await api.useMigrationStripe(), false);
assert.equal((await api.findStripePayment('pi_new')).migrated, true);
console.log('PASS: activation and account checks, legacy and new resource routing, store isolation, no fallback on network errors, and rollback continuity.');
