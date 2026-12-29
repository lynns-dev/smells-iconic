// Render the actual shared checkout address component with server rendering;
// do not use any live requests or accounts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');
const context = vm.createContext({ console });
const { code } = babel.transformFileSync('components/AddressFields.jsx', {
  babelrc: false, configFile: false,
  presets: [[require.resolve('next/babel'), { 'preset-env': { modules: false, targets: { node: 'current' } }, 'preset-react': { runtime: 'classic' } }]],
});
const mod = new vm.SourceTextModule(code, { context });
await mod.link(spec => {
  const exports = spec.startsWith('@babel/runtime/')
    ? { default: require('next/dist/compiled/' + spec) }
    : spec === 'react' ? { default: React }
    : spec.endsWith('/theme') ? { T: { white: '#fff', line: '#ddd', ink: '#000', soft: '#666' } }
    : spec.endsWith('/puertoRicoShipping') ? { isPuertoRicoZip: () => false }
    : spec.endsWith('/addressAutocomplete') ? { fetchAddressSuggestions: () => [] }
    : null;
  if (!exports) throw new Error(`Unexpected import ${spec}`);
  return new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context });
});
await mod.evaluate();

const AddressFields = mod.namespace.default;
const address = { name: '', firstName: '', lastName: '', address: '', apt: '', city: '', state: '', zip: '' };
for (const simplified of [false, true]) {
  for (const idPrefix of ['ship', 'bill']) {
    for (const value of [address, { ...address, phone: '555-0100' }]) {
      const markup = renderToStaticMarkup(React.createElement(AddressFields, { value, onChange() {}, idPrefix, inputStyle: {}, simplified, allowPuertoRico: true }));
      assert.doesNotMatch(markup, /placeholder="Phone|autocomplete="[^"]*tel|id="[^"]*phone|555-0100/i);
      assert.match(markup, /placeholder="Address"/);
      assert.match(markup, /placeholder="Apartment, suite, etc\. \(optional\)"/);
      assert.match(markup, /placeholder="ZIP code"/);
      assert.match(markup, simplified ? /placeholder="Full name"/ : /placeholder="First name"/);
      assert.match(markup, /required=""/);
    }
  }
}
const checkout = fs.readFileSync('pages/checkout.jsx', 'utf8');
assert.equal((checkout.match(/<AddressFields /g) || []).length, 4, 'both checkout variants use the same shared address component');
assert.doesNotMatch(checkout, /placeholder="Phone/i);
console.log('PASS: no phone input in rendered shipping and billing fields, both layouts, including resumed sessions; required address fields remain.');
