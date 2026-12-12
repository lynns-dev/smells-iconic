let pending;
export const STRIPE_CONNECTIONS = ['https://js.stripe.com', 'https://b.stripecdn.com'];

export function preconnectStripe() {
  if (typeof document === 'undefined') return;
  for (const href of STRIPE_CONNECTIONS) {
    if (document.querySelector('link[rel="preconnect"][href="' + href + '"]')) continue;
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  }
}

// Cart and both payment components share a single Stripe.js download.
export function loadStripe() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Stripe requires a browser.'));
  if (window.Stripe) return Promise.resolve(window.Stripe);
  if (pending) return pending;

  const script = document.createElement('script');
  script.src = 'https://js.stripe.com/endive/stripe.js';
  script.async = true;
  const promise = new Promise((resolve, reject) => {
    let timer;
    const finish = (loaded) => {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      if (loaded && window.Stripe) {
        resolve(window.Stripe);
      } else {
        script.remove();
        reject(new Error('Payment form could not load.'));
      }
    };
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    timer = setTimeout(() => finish(false), 5000);
    document.head.appendChild(script);
  });
  pending = promise;
  // A failed preload must not poison the next checkout attempt.
  promise.catch(() => { if (pending === promise) pending = null; });
  return promise;
}
