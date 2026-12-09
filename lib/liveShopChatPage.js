import { getProductById } from './products';

const labels=Object.freeze({
  "/": "Home",
  "/shop": "Shop",
  "/cart": "Cart",
  "/checkout": "Checkout",
  "/shipping": "Shipping policy",
  "/returns": "Return policy",
  "/privacy": "Privacy policy",
  "/terms": "Terms",
  "/contact": "Contact",
  "/booty-acne": "Booty acne guide",
  "/butt-scrub-butt-acne": "Butt acne scrub guide",
  "/butt-scrub-dark-spots": "Dark spots scrub guide",
  "/questions": "Ask Us Anything",
  "/quiz": "Find My Routine",
  "/rituals": "Shower Rituals",
  "/stories": "Real Stories",
  "/scent": "Scents",
  "/switch-to-veil": "Switch to Veil",
  "/offer": "Offer page",
  "/offer2": "Offer page 2",
  "/offer3": "Offer page 3",
  "/offer/booty-duo": "Booty Duo offer"
});

// Store known public routes only. Checkout parameters, private routes,
// malformed input, and arbitrary paths never become chat metadata.
export function cleanPage(value) {
  if(typeof value!=='string' || !value || value.length>512 || !/^\/(?!\/)/.test(value))return '';
  const path=value.split(/[?#]/,1)[0].toLowerCase().replace(/\/+$/,'')||'/';
  if(path==='/checkout' || /^\/checkout-[a-z0-9-]+$/.test(path))return '/checkout';
  if(Object.prototype.hasOwnProperty.call(labels,path))return path;
  const product=/^\/product\/([a-z0-9-]{1,80})$/.exec(path);
  return product && getProductById(product[1]) ? path : '';
}

export function chatPageLabel(value) {
  const path=cleanPage(value);
  if(!path)return '';
  return labels[path] || getProductById(path.slice('/product/'.length))?.name || '';
}
