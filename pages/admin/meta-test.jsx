import React, { useState } from 'react';
import { verifySession, SESSION_COOKIE } from '../../lib/adminAuth';

export async function getServerSideProps({ req, res }) {
  res.setHeader('Cache-Control', 'no-store');
  if (!await verifySession(req.cookies[SESSION_COOKIE])) return { redirect: { destination: '/admin', permanent: false } };
  return { props: {} };
}

export default function MetaTest() {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  async function run(e) {
    e.preventDefault(); setBusy(true); setStatus(null);
    try {
      const response = await fetch('/api/admin/meta-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      setStatus(await response.json());
    } catch (error) { setStatus({ error: error.message }); }
    finally { setBusy(false); }
  }
  return <main style={{maxWidth:640, margin:'64px auto',padding:24,fontFamily:'Arial,sans-serif'}}>
    <a href="/admin">Back to admin</a><h1>Meta server event test</h1>
    <p>LYNNS01 · 1270406107885515</p>
    <p>Send four synthetic server events using your Meta test code. No orders, charges, or live conversion events are created.</p>
    <form onSubmit={run}><label htmlFor="code">Test event code</label><br />
      <input id="code" value={code} onChange={e=>setCode(e.target.value)} required pattern="TEST[0-9]{4,12}" style={{padding:12,margin:'8px 0',fontSize:16}} /><br />
      <button disabled={busy} style={{padding:12}}>{busy ? 'Sending…' : 'Send test events'}</button>
    </form>
    {status && <section aria-live="polite">{status.error && <p role="alert">{status.error}</p>}{status.results?.map(r=><p key={r.eventId}><strong>{r.eventName}: {r.ok ? 'Accepted by Meta' : 'Failed'}</strong><br/><small>{r.eventId}</small>{r.error && <><br/>{r.error}</>}</p>)}</section>}
  </main>;
}
