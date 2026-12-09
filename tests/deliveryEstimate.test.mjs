import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutDeliveryEstimate } from '../lib/deliveryEstimate.mjs';

test('mainland ranges appear after destination lookup, without personal details', () => {
  const ca = checkoutDeliveryEstimate({ zip: '91501', state: 'CA', city: 'Burbank' });
  const ny = checkoutDeliveryEstimate({ zip: '10001-0101', state: 'NY', city: 'New York' });
  assert.deepEqual(ca, { destination: 'Burbank, CA', short: '2–8 business days after shipping', offshore: false });
  assert.equal(ny.destination, 'New York, NY');
  assert.equal(ny.short, ca.short);
});

test('offshore addresses never receive mainland delivery timing', () => {
  for (const [state, zip, destination] of [['PR','00901','Puerto Rico'], ['AK','99501','Alaska'], ['HI','96813','Hawaii']]) {
    const eta = checkoutDeliveryEstimate({ zip, state });
    assert.deepEqual(eta, { destination, short: '10 days or more after shipping', offshore: true });
    assert.equal(checkoutDeliveryEstimate({ zip, state: 'CA', city: 'Burbank' }), null);
  }
});

test('incomplete lookups, invalid ZIPs and mismatched states never show a mainland fallback', () => {
  for (const address of [{}, {zip:'9150',state:'CA',city:'Burbank'}, {zip:'91501',state:'PR'},
    {zip:'91501',state:'AK'}, {zip:'91501',state:'HI'}, {zip:'00000',state:'CA',city:'Burbank'},
    {zip:'00801',state:'CA',city:'Burbank'}, {zip:'96799',state:'HI'}, {zip:'91501',state:'XX',city:'Burbank'},
    {zip:'91501',state:'CA',city:''}]) assert.equal(checkoutDeliveryEstimate(address), null);
});

test('clearing or changing ZIP away from a prior destination recomputes the estimate', () => {
  const first = { zip:'00901', city:'San Juan', state:'PR' };
  assert.equal(checkoutDeliveryEstimate(first).offshore, true);
  assert.equal(checkoutDeliveryEstimate({ ...first, zip:'10001', city:'', state:'' }), null);
  assert.equal(checkoutDeliveryEstimate({ zip:'10001', city:'New York', state:'NY' }).offshore, false);
});
