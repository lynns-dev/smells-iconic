// Report by first tracked visit, not the hour a payment arrived. Otherwise
// returning buyers can inflate a quiet hour's rate (even above 100%).
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ZONE = 'America/Los_Angeles';
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const hourFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const localTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function conversionDay(ts) {
  return dateFormat.format(new Date(ts));
}

export function conversionDates(now = Date.now()) {
  const day = Date.parse(conversionDay(now) + 'T12:00:00Z');
  return Array.from({ length: 7 }, (_, i) => new Date(day - i * DAY).toISOString().slice(0, 10));
}

export function siteChangeTime(ts) {
  return localTimeFormat.format(new Date(ts));
}

export function siteChangeTimestamp(date, time) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const midnight = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight)) return null;
  const minute = Number(time.slice(3)) * 60000;
  const matches = [];
  for (let hour = midnight; hour < midnight + 2 * DAY; hour += HOUR) {
    const ts = hour + minute;
    if (conversionDay(ts) === date && siteChangeTime(ts) === time) matches.push(ts);
  }
  return matches.length === 1 ? matches[0] : null;
}

export function siteChangesByHour(changes, date, now) {
  const hours = new Map();
  const seen = new Set();
  for (const change of changes) {
    const ts = Date.parse(change?.at);
    if (!Number.isFinite(ts) || ts > now || conversionDay(ts) !== date ||
        typeof change?.label !== 'string' || !change.label.trim()) continue;
    const id = `${Math.floor(ts / 60000)}:${change.label.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const hour = Math.floor(ts / HOUR) * HOUR;
    if (!hours.has(hour)) hours.set(hour, []);
    hours.get(hour).push({ at: new Date(ts).toISOString(), time: siteChangeTime(ts), label: change.label });
  }
  for (const matches of hours.values()) matches.sort((a,b) => a.at.localeCompare(b.at));
  return hours;
}

export function ratePercent(purchased, visitors) {
  return visitors ? Math.round((purchased / visitors) * 1000) / 10 : null;
}

export function hourlyConversion({ date, now, visits, orders, sessionLinks = new Map(), trackedVisitors, siteChanges = [] }) {
  const midnightUtc = Date.parse(date + 'T00:00:00Z');
  const hours = new Map();
  const marks = siteChangesByHour(siteChanges, date, now);
  for (let start = midnightUtc; start < midnightUtc + 2 * DAY && start <= now; start += HOUR) {
    if (conversionDay(start) !== date) continue;
    hours.set(start, { start, label: hourFormat.format(new Date(start)), visitors: 0, purchased: 0, rate: null, inProgress: now < start + HOUR, changes: marks.get(start) || [] });
  }
  const first = new Map();
  for (const { id, ts } of visits) {
    if (!id || !Number.isFinite(ts) || ts > now || !hours.has(Math.floor(ts / HOUR) * HOUR)) continue;
    if (!first.has(id) || first.get(id) > ts) first.set(id, ts);
  }
  const buyers = new Set();
  let unmatchedOrders = 0;
  const seenOrders = new Set();
  for (const order of orders) {
    const ts = Date.parse(order.createdAt);
    if (!order.id || seenOrders.has(order.id) || order.status === 'cancelled' || order.status === 'refunded' ||
        !Number.isFinite(ts) || ts > now || conversionDay(ts) !== date) continue;
    seenOrders.add(order.id);
    const session = order.meta?.sessionId;
    const id = sessionLinks.get(session) || session;
    if (id && first.has(id) && first.get(id) <= ts) buyers.add(id);
    else unmatchedOrders++;
  }
  // Per-minute aggregates allow an exact change time comparison, with no
  // shopper identifiers or contact details leaving the server.
  const minutes = new Map();
  for (const [id, ts] of first) {
    const hour = hours.get(Math.floor(ts / HOUR) * HOUR);
    const localMinute = localTimeFormat.format(new Date(ts));
    const minute = minutes.get(localMinute) || { time: localMinute, visitors: 0, purchased: 0 };
    hour.visitors++;
    minute.visitors++;
    if (buyers.has(id)) {
      hour.purchased++;
      minute.purchased++;
    }
    minutes.set(localMinute, minute);
  }
  for (const hour of hours.values()) hour.rate = ratePercent(hour.purchased, hour.visitors);
  return {
    date, asOf: now,
    hours: [...hours.values()],
    minutes: [...minutes.values()].sort((a, b) => a.time.localeCompare(b.time)),
    visitors: first.size, purchased: buyers.size, rate: ratePercent(buyers.size, first.size),
    trackedVisitors, unmatchedOrders,
    repeatedHour: hours.size === 25 || new Set([...hours.values()].map(h => h.label.replace(/ [A-Z]{2,5}$/, ''))).size < hours.size,
  };
}

export function compareAtTime(minutes, cutoff) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff)) return null;
  const before = { visitors: 0, purchased: 0 };
  const after = { visitors: 0, purchased: 0 };
  for (const bucket of minutes) {
    const side = bucket.time < cutoff ? before : after;
    side.visitors += bucket.visitors;
    side.purchased += bucket.purchased;
  }
  before.rate = ratePercent(before.purchased, before.visitors);
  after.rate = ratePercent(after.purchased, after.visitors);
  return { before, after };
}
