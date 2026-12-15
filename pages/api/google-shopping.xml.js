import { PRODUCTS } from '../../lib/products';

const SITE = 'https://www.smellsiconic.com';
const XML_NS = 'http://base.google.com/ns/1.0';
// Stable, directly purchasable storefront items only. Archive returns and
// experiment-gated perfume are intentionally excluded until launch QA.
const INCLUDED_MISTS = new Set(['babygirl', 'cherry-afterglow', 'daddy-is-a-state-of-mind']);
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const attr = (key, value) => `<g:${key}>${escape(value)}</g:${key}>`;

export function buildMerchantFeed(products) {
  const items = products.filter(p => INCLUDED_MISTS.has(p.id) && !p.archived &&
    p.category === 'body-mist' && typeof p.name === 'string' && typeof p.description === 'string' &&
    Number.isFinite(p.price) && p.price > 0 && /^\/images\/[a-z0-9._-]+$/i.test(p.images?.[0] ?? ''));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="${XML_NS}"><channel><title>Smells Iconic</title><link>${SITE}</link><description>Smells Iconic body mist catalog</description>\n${items.map(p => `<item>${[
    ['id', p.id], ['title', p.name], ['description', p.description],
    ['link', `${SITE}/product/${encodeURIComponent(p.id)}`], ['image_link', SITE + p.images[0]],
    ['availability', 'in_stock'], ['price', `${p.price.toFixed(2)} USD`],
    ['condition', 'new'], ['brand', 'Smells Iconic'], ['product_type', 'Body Mist'],
  ].map(([key, value]) => attr(key, value)).join('')}</item>`).join('\n')}\n</channel></rss>\n`;
}

export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
  return req.method === 'HEAD' ? res.status(200).end() : res.status(200).send(buildMerchantFeed(PRODUCTS));
}
