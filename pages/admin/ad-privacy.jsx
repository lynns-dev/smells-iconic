import React, { useState } from 'react';

export default function AdPrivacy() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = new FormData(form).get('email');
    setBusy(true);
    try {
      const res = await fetch('/api/admin/ad-privacy', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
      });
      const data = await res.json();
      setMessage(data.ok ? 'Purchase matching opt-out saved.' : data.error || 'Opt-out was not saved.');
      if (data.ok) form.reset();
    } catch { setMessage('Opt-out was not saved. Try again.'); }
    finally { setBusy(false); }
  }
  return <main style={{ maxWidth: 540, margin: '3rem auto', padding: '0 20px' }}>
    <a href="/admin">Back to admin</a>
    <h1>Meta Purchase matching opt-out</h1>
    <p>Use the customer’s checkout email. This blocks the extra hashed matching fields on future purchases; it does not change email subscriptions or remove past events.</p>
    <form onSubmit={save}>
      <label>Checkout email <input name="email" type="email" required maxLength={254} /></label>{' '}
      <button type="submit" disabled={busy}>Record opt-out</button>
    </form>
    <p role="status">{message}</p>
  </main>;
}
