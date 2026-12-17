import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { purchaseMatchAllowed, buildPurchaseMatchData } from '../lib/metaPurchaseMatch.mjs';
const key = 'store_ads_consent';
const yes = { cookie: key + '=granted' };
assert.equal(purchaseMatchAllowed(yes, key, 'true'), true);
for (const h of [{}, {...yes,'sec-gpc':'1'}, {...yes,dnt:'1'},
  {cookie:key+'=denied; '+yes.cookie}, {cookie:yes.cookie+'; '+yes.cookie},
  {cookie:'newsletter=granted'}]) assert.equal(purchaseMatchAllowed(h,key,'true'),false);
assert.equal(purchaseMatchAllowed(yes,key,'false'),false);
const got = buildPurchaseMatchData({name:'Test O’Neill', address:{line1:'excluded',city:'Los Angeles',state:'CA',postal_code:'91607-1234',country:'US'}});
const hash = v => [createHash('sha256').update(v).digest('hex')];
assert.deepEqual(got,{fn:hash('test'),ln:hash('oneill'),ct:hash('losangeles'),st:hash('ca'),zp:hash('91607'),country:hash('us')});
assert.deepEqual(buildPurchaseMatchData({name:'Test O’Neill',address:{country:'CA'}}),{});
assert.deepEqual(buildPurchaseMatchData(),{});
