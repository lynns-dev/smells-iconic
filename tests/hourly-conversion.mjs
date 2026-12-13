import assert from 'node:assert/strict';
import { compareAtTime, conversionDates, hourlyConversion } from '../lib/hourlyConversion.js';

const ts = (when) => Date.parse(when);
const date = '2026-12-12';
const now = ts('2026-12-13T04:05:00Z'); // 8:05 p.m. PST, still December 12
const visit = (id, when) => ({ id, ts: ts(when) });
const order = (id, sessionId, createdAt, status = 'paid') => ({ id, meta: { sessionId }, createdAt, status });
const report = hourlyConversion({
  date, now, trackedVisitors: 4,
  visits: [
    visit('a', '2026-12-13T00:52:00Z'), visit('a', '2026-12-13T02:00:00Z'),
    visit('b', '2026-12-13T01:10:00Z'), visit('c', '2026-12-13T03:00:00Z'),
    visit('other-day', '2026-12-12T07:00:00Z'), visit('future', '2026-12-13T04:06:00Z'),
  ],
  sessionLinks: new Map([['s1','a'], ['s2','a'], ['s3','b']]),
  orders: [
    order('1','s1','2026-12-13T01:10:00Z'), order('2','s2','2026-12-13T02:30:00Z'),
    order('2','s2','2026-12-13T02:30:00Z'), order('3','s3','2026-12-13T01:59:00Z'),
    order('4','c','2026-12-13T03:10:00Z','refunded'), order('5','c','2026-12-13T03:20:00Z','cancelled'),
    order('6','unmatched','2026-12-13T03:12:00Z'), order('7','c','2026-12-13T10:00:00Z'),
  ],
});
assert.equal(report.visitors, 3);
assert.equal(report.purchased, 2);
assert.equal(report.rate, 66.7);
assert.equal(report.unmatchedOrders, 1);
assert.equal(report.trackedVisitors, 4);
assert.equal(report.hours.at(-1).label, '8:00 PM PST');
assert.equal(report.hours.at(-1).inProgress, true);
assert.equal(report.hours.at(-1).rate, null);
assert.equal(report.hours[16].purchased, 1, 'payment attributed to first visit, not payment hour');
assert.deepEqual(compareAtTime(report.minutes, '17:10'), {
  before: { visitors: 1, purchased: 1, rate: 100 },
  after: { visitors: 2, purchased: 1, rate: 50 },
});
assert.equal(compareAtTime(report.minutes, '24:00'), null);
assert.deepEqual(conversionDates(now).slice(0, 2), ['2026-12-12', '2026-12-11']);
const dst = (date) => hourlyConversion({ date, now, visits: [], orders: [] });
assert.equal(dst('2026-11-01').hours.length, 25);
assert.equal(dst('2026-11-01').repeatedHour, true);
assert.deepEqual(dst('2026-11-01').hours.slice(1, 3).map(h => h.label), ['1:00 AM PDT', '1:00 AM PST']);
assert.equal(dst('2026-03-08').hours.length, 23);
assert.equal(dst('2026-03-08').repeatedHour, false);
console.log('Hourly conversion: Pacific boundaries, DST, deduplication, joins, refunds, cutoff, and empty hours passed.');

const { siteChangeTimestamp, siteChangesByHour } = await import('../lib/hourlyConversion.js');
assert.equal(siteChangeTimestamp('2026-12-12', '17:10'), ts('2026-12-13T01:10:00Z'));
assert.equal(siteChangeTimestamp('2026-11-01', '01:15'), null, 'an ambiguous fall-back minute needs an explicit offset');
assert.equal(siteChangeTimestamp('2026-03-08', '02:15'), null, 'a skipped spring-forward minute cannot be marked');
assert.equal(siteChangeTimestamp('2026-12-12', '25:00'), null);
const changes = [
  { at: '2026-12-13T01:10:27Z', label: 'Billing fields' },
  { at: '2026-12-13T01:10:00Z', label: 'Billing fields' },
  { at: '2026-12-13T01:52:00Z', label: 'Wallet update' },
  { at: '2026-12-13T04:06:00Z', label: 'Not live yet' },
  { at: '2026-12-12T06:15:00Z', label: 'Other date' },
];
const marks = siteChangesByHour(changes, date, now);
assert.equal(marks.size, 1);
assert.deepEqual(marks.get(ts('2026-12-13T01:00:00Z')).map(m=>m.time), ['17:10', '17:52']);
const noTraffic = hourlyConversion({ date, now, visits: [], orders: [], siteChanges: changes });
assert.equal(noTraffic.hours[17].visitors, 0);
assert.equal(noTraffic.hours[17].changes.length, 2);
assert.equal(noTraffic.hours[17].rate, null, 'a change is not an observation of traffic');
console.log('Site change markers: timezone, deduplication, multiple changes, and zero-traffic hours passed.');
