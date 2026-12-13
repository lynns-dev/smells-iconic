import {
  getConversionSessionLinks, getConversionVisits, getEventCounts, getOrders, getRecentVisitors,
} from '../../../lib/analyticsStore';
import { conversionDates, conversionDay, hourlyConversion } from '../../../lib/hourlyConversion';

// Admin-session middleware covers /api/admin/*; this endpoint returns only
// aggregate rows and never exposes the session, visitor or order IDs.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const now = Date.now();
  const dates = conversionDates(now);
  const date = req.query.date || dates[0];
  if (!dates.includes(date)) return res.status(400).json({ error: 'Choose a date from the last 7 Pacific days.' });

  try {
    const [saved, recent, orders, events] = await Promise.all([
      getConversionVisits(date), getRecentVisitors(1000), getOrders(date), getEventCounts([date]),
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
      ...hourlyConversion({ date, now, visits, orders, sessionLinks: sessions, trackedVisitors: events.pageview }),
      dates,
    });
  } catch (err) {
    console.error('Hourly conversion report failed:', err.message);
    return res.status(500).json({ error: 'Could not load hourly conversion.' });
  }
}
