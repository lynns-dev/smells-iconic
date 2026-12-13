import {
  getConversionSessionLinks, getConversionVisits, getEventCounts, getManualSiteChanges, getOrders, getRecentVisitors, saveManualSiteChange,
} from '../../../lib/analyticsStore';
import { conversionDates, conversionDay, hourlyConversion, siteChangeTimestamp } from '../../../lib/hourlyConversion';

import { STOREFRONT_CHANGES } from '../../../lib/storefrontChanges';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

function sameOriginJson(req) {
  try {
    return req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json' &&
      new URL(req.headers.origin).host === req.headers.host;
  } catch { return false; }
}

// Admin-session middleware covers /api/admin/*; this endpoint returns only
// aggregate rows and never exposes the session, visitor or order IDs.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const now = Date.now();
  const dates = conversionDates(now);
  const date = req.method === 'POST' ? req.body?.date : (req.query.date || dates[0]);
  if (!dates.includes(date)) return res.status(400).json({ error: 'Choose a date from the last 7 Pacific days.' });

  if (req.method === 'POST') {
    if (!sameOriginJson(req)) return res.status(403).json({ error: 'The site-change request must come from this dashboard.' });
    const time = req.body?.time;
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().replace(/\s+/g, ' ') : '';
    const at = siteChangeTimestamp(date, time);
    if (at == null || at > now || !label || label.length > 120) {
      return res.status(400).json({ error: 'Enter a past, unambiguous Pacific time and a short change description.' });
    }
    try {
      if (!await saveManualSiteChange(date, at, label)) return res.status(409).json({ error: 'This date already has the maximum number of saved markers.' });
      return res.status(200).json({ change: { at: new Date(at).toISOString(), time, label } });
    } catch (err) {
      console.error('Hourly marker save failed:', err.message);
      return res.status(500).json({ error: 'Could not save that change marker.' });
    }
  }

  try {
    const [saved, recent, orders, events, manualChanges] = await Promise.all([
      getConversionVisits(date), getRecentVisitors(1000), getOrders(date), getEventCounts([date]),
      getManualSiteChanges(date).catch(err => { console.error('Hourly markers unavailable:', err.message); return []; }),
    ]);
    const visits = [...saved];
    const sessions = new Map();
    for (const v of recent) {
      if (!Number.isFinite(v.ts) || conversionDay(v.ts) !== date) continue;
      const id = v.visitorId || v.sessionId;
      visits.push({ id, ts: v.ts });
      if (v.sessionId && id) sessions.set(v.sessionId, id);
    }
    const links = await getConversionSessionLinks(orders.map(order => order.meta?.sessionId));
    for (const [session, id] of links) sessions.set(session, id);
    return res.status(200).json({
      ...hourlyConversion({ date, now, visits, orders, sessionLinks: sessions, trackedVisitors: events.pageview, siteChanges: [...STOREFRONT_CHANGES, ...manualChanges] }),
      dates,
    });
  } catch (err) {
    console.error('Hourly conversion report failed:', err.message);
    return res.status(500).json({ error: 'Could not load hourly conversion.' });
  }
}
