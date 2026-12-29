// Exercise the actual shared announcement component without any browser,
// checkout or external service calls. The same banner is used for all widths.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const babel = require('next/dist/compiled/babel/core');
const { code } = babel.transformFileSync('components/TopBanner.jsx', {
  babelrc: false, configFile: false,
  presets: [[require.resolve('next/babel'), { 'preset-env': {modules:false,targets:{node:'current'}}, 'preset-react':{runtime:'classic'}}]],
});
let active = null;
const React = {
  Fragment: Symbol('Fragment'),
  createElement: (type, props, ...children) => ({type, props: {...props, children}}),
  useState: () => [active, () => {}],
  useEffect: () => {},
};
const context = vm.createContext({});
const copy = new vm.SourceTextModule(fs.readFileSync('lib/newYearBogo.js','utf8'), { context });
const promo = new vm.SourceTextModule(fs.readFileSync('lib/promos.js','utf8'), { context });
const component = new vm.SourceTextModule(code, { context });
await component.link(spec => {
  if (spec.endsWith('/newYearBogo')) return copy;
  if (spec.endsWith('/promos')) return promo;
  const exports = spec === 'react' ? { default: React }
    : spec === 'styled-jsx/style' ? { default: 'Style' }
    : spec.endsWith('/theme') ? { T: {ink:'#000',white:'#fff',sans:'sans-serif'} }
    : spec.startsWith('@babel/runtime/') ? { default: require('next/dist/compiled/' + spec) }
    : null;
  if (!exports) throw new Error(`Unexpected import ${spec}`);
  return new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context });
});
await component.evaluate();
const TopBanner = component.namespace.default;
const announcement = () => TopBanner().props.children[0];
active = promo.namespace.activePromo(Date.parse('2026-12-28T17:00:00-08:00'));
assert.equal(active.type, 'bogo');
assert.deepEqual(announcement().props.children, ['Buy ONE, Get one 50% OFF • Automatic • Ends 1/4']);
assert.match(active.banner, /CAN’T COMBINE WITH CODES/);
assert.equal(active.code, '');
active = promo.namespace.activePromo(copy.namespace.BOGO_END - 1);
assert.deepEqual(announcement().props.children, ['Buy ONE, Get one 50% OFF • Automatic • Ends 1/4']);
active = promo.namespace.activePromo(copy.namespace.BOGO_END);
assert.equal(announcement(), false);
active = { type:'percent', code:'JINGLE15', banner:'15% OFF WITH CODE JINGLE15' };
assert.deepEqual(announcement().props.children, [active.banner]);
console.log('PASS exact New Year announcement, shared desktop/mobile banner, preserved nonstacking callout, Pacific cutoff and existing promo fallback.');
