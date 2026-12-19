// Buyer-local calendar dates, rather than fixed 24-hour increments across DST.
export function checkoutArrivalWindow(now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setHours(3, 0, 0, 0);
  if (now >= cutoff) cutoff.setDate(cutoff.getDate() + 1);
  const processingDate = new Date(cutoff);
  // Today is the processing day when today's cutoff hasn't passed;
  // otherwise the next cutoff and processing day are both tomorrow.
  const arrival = days => {
    const d = new Date(processingDate);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + days);
    return d;
  };
  return { cutoff, first: arrival(4), last: arrival(7) };
}

export function countdownLabel(ms) {
  const mins = Math.ceil(Math.max(0, ms) / 60_000);
  if (mins <= 1) return 'the next minute';
  const hours = Math.floor(mins / 60);
  const remainder = mins % 60;
  return 'the next ' + [
    hours && `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    remainder && `${remainder} ${remainder === 1 ? 'minute' : 'minutes'}`,
  ].filter(Boolean).join(' and ');
}
