import { readFileSync } from 'node:fs';

// Isolated route and middleware contracts. No live storage or network.

async function verify(read) {
  const results = [];
  function check(condition, label) {
    if (!condition) throw new Error(label);
    results.push(label);
  }
  function load(path, bindings, exports, isDefault = false) {
    const code = read(path).replace(/^import [^\n]+\n/gm, '').replace(/^export (default )?/gm, '');
    return new Function(...Object.keys(bindings), code + '\nreturn ' + (isDefault ? exports[0] : '{' + exports.join(',') + '}'))(...Object.values(bindings));
  }
  const productId = 'fixture';
  const PRODUCTS = [{ id: productId, name: 'Test product' }];
  const base = 'https://isolated.invalid/';
  const kv = new Map([
    ['reviews:fixture', JSON.stringify([{ id: 'existing', status: 'approved', rating: 5, text: 'Existing review' }])],
    ['admin_session:fixture-session', '1'],
  ]);
  const process = { env: { KV_REST_API_URL: base.slice(0, -1), KV_REST_API_TOKEN: 'fixture-only' } };
  const fetch = async (url, opts) => {
    if (!url.startsWith(base) || opts.headers.Authorization !== 'Bearer fixture-only') throw new Error('Unexpected external request');
    const [op, key] = url.slice(base.length).split('/');
    if (op === 'get') return { ok: true, json: async () => ({ result: kv.get(key) ?? null }) };
    if (op === 'set' && opts.method === 'POST') {
      kv.set(key, opts.body);
      return { ok: true };
    }
    throw new Error('Unexpected operation');
  };
  const storage = load('lib/reviewsStore.js', { process, fetch }, ['getReviews', 'addReview', 'deleteReview', 'approveReview']);
  const { buildReview } = load('lib/buildReview.js', { PRODUCTS }, ['buildReview']);
  const console = { error: (_label, err) => { throw err; } };
  const bindings = { PRODUCTS, buildReview, console, ...storage };
  const publicHandler = load('pages/api/reviews.js', bindings, ['handler'], true);
  const adminHandler = load('pages/api/admin/reviews.js', bindings, ['handler'], true);
  const NextResponse = { next: () => ({ next: true }), json: (body, init) => ({ statusCode: init.status, body }) };
  const { config, middleware } = load('middleware.js', { NextResponse, process, fetch }, ['config', 'middleware']);
  check(config.matcher.includes('/api/admin/:path*'), 'Admin routes are covered by session middleware');
  const response = () => ({
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
  });
  const call = (handler, method, body, query = { productId }) => handler({ method, body, query }, response());
  async function admin(method, body, token) {
    const guard = await middleware({ nextUrl: { pathname: '/api/admin/reviews' }, cookies: { get: () => token ? { value: token } : undefined } });
    return guard.next ? call(adminHandler, method, body) : guard;
  }
  const initial = (await call(publicHandler, 'GET')).body;
  check(initial.count === 1 && initial.average === 5 && initial.reviews[0].id === 'existing', 'Existing approved reviews and scores are unchanged');
  const entry = { productId, rating: 3, text: 'Synthetic shopper review', author: 'Fixture' };
  const submission = await call(publicHandler, 'POST', entry);
  check(submission.statusCode === 200 && submission.body.review.status === 'pending', 'New shopper reviews go to moderation');
  const counts = (await call(publicHandler, 'GET', undefined, {})).body;
  check(submission.body.count === 1 && counts[productId].count === 1 && counts[productId].average === 5, 'Pending reviews do not affect public counts or rating');
  check((await call(publicHandler, 'POST', { ...entry, text: {} })).statusCode === 400 && (await call(publicHandler, 'POST', { ...entry, rating: 0 })).statusCode === 400, 'Malformed review input is rejected');
  check((await admin('POST', entry)).statusCode === 401 && (await admin('POST', entry, 'unknown-session')).statusCode === 401, 'Admin imports require a verified session');
  const token = 'fixture-session';
  const queue = (await admin('GET', undefined, token)).body.reviews;
  check(queue.some((row) => row.id === submission.body.review.id && row.status === 'pending'), 'Authenticated admins can see the moderation queue');
  const imported = await admin('POST', { ...entry, rating: 4, text: 'Synthetic imported review' }, token);
  check(imported.statusCode === 200 && imported.body.review.status === 'approved' && (await call(publicHandler, 'GET')).body.count === 2, 'Authenticated imports retain immediate publishing');
  const approved = await admin('PATCH', { productId, reviewId: submission.body.review.id, action: 'approve' }, token);
  const published = (await call(publicHandler, 'GET')).body;
  check(approved.statusCode === 200 && published.count === 3 && published.average === 4, 'Admin approval updates visibility and rating');
  const removed = await admin('DELETE', { productId, reviewId: imported.body.review.id }, token);
  check(removed.statusCode === 200 && (await call(publicHandler, 'GET')).body.count === 2, 'Admin deletion behavior is unchanged');
  const ui = read('pages/admin/index.jsx');
  check((ui.match(/fetch\('\/api\/admin\/reviews',\s*\{\s*method: 'POST'/g) || []).length === 2 && !ui.includes("fetch('/api/reviews',"), 'Both single and CSV imports use the authenticated endpoint');
  return results;
}

const results = await verify((path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
for (const result of results) console.log('PASS: ' + result);
