let pending;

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
