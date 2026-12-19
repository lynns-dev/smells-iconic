import assert from 'node:assert/strict';
import { checkoutArrivalWindow, countdownLabel } from '../lib/checkoutArrivalWindow.mjs';

for (const [zone, month, day] of [
  ['America/Los_Angeles', 2, 14], // daylight-saving start
  ['America/New_York', 10, 7], // daylight-saving end
  ['America/Phoenix', 11, 31], // calendar-year rollover
]) {
  process.env.TZ = zone;
  const before = checkoutArrivalWindow(new Date(2027, month, day, 2, 59, 59));
  const after = checkoutArrivalWindow(new Date(2027, month, day, 3));
  // A nonexistent time normalizes to 3:59 on spring-forward day.
  const skippedHour = month === 2 && zone !== 'America/Phoenix';
  if (!skippedHour) assert.equal(before.cutoff.getDate(), day);
  assert.equal(after.cutoff.getHours(), 3);
  assert.equal(after.cutoff.getTime(), new Date(2027, month, day + 1, 3).getTime());
  assert.equal(after.first.getTime(), new Date(2027, month, day + 5, 12).getTime());
  assert.equal(after.last.getTime(), new Date(2027, month, day + 8, 12).getTime());
  const midnight = checkoutArrivalWindow(new Date(2027, month, day, 0));
  assert.equal(midnight.first.getTime(), new Date(2027, month, day + 4, 12).getTime());
}
assert.equal(countdownLabel(75 * 60000), 'the next 1 hour and 15 minutes');
assert.equal(countdownLabel(60 * 60000), 'the next 1 hour');
assert.equal(countdownLabel(1000), 'the next minute');
