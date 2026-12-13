import React from 'react';
import { T } from '../lib/adminTheme';
import { compareAtTime } from '../lib/hourlyConversion';

const DASH = '—';
const pct = (value) => value == null ? DASH : `${value.toFixed(1)}%`;
const markerTime = (at) => new Date(at).toLocaleTimeString('en-US', {
  timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const dateLabel = (date) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
  timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric',
});

export default function HourlyConversion({ refreshKey }) {
  const [date, setDate] = React.useState('');
  const [dates, setDates] = React.useState([]);
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');
  const [changeTime, setChangeTime] = React.useState('');
  const [showAll, setShowAll] = React.useState(false);
  const [openHour, setOpenHour] = React.useState(null);
  const [adding, setAdding] = React.useState(false);
  const [description, setDescription] = React.useState('');
  const [saveStatus, setSaveStatus] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [revision, setRevision] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    let ongoing = false;
    const controller = new AbortController();
    async function load() {
      if (ongoing || document.visibilityState === 'hidden') return;
      ongoing = true;
      try {
        const query = date ? '?date=' + encodeURIComponent(date) : '';
        const response = await fetch('/api/admin/hourly-conversion' + query, { cache: 'no-store', signal: controller.signal });
        if (response.status === 400 && date) {
          if (active) { setDate(''); setChangeTime(''); setData(null); }
          return;
        }
        if (!response.ok) throw new Error('Hourly conversion couldn’t load. It will retry automatically.');
        const result = await response.json();
        if (active) { setData(result); setDates(result.dates); setError(''); }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        ongoing = false;
      }
    }
    load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [date, refreshKey, revision]);

  const comparison = data && !data.repeatedHour ? compareAtTime(data.minutes, changeTime) : null;
  const max = data ? Math.max(1, ...data.hours.map(row => row.rate || 0)) : 1;
  const shownDate = data?.date || date || dates[0];
  const hours = data ? [...data.hours].reverse() : [];
  const shownHours = showAll ? hours : hours.filter((row, i) => i < 8 || row.changes?.length);
  const hasCoverageGap = data && data.trackedVisitors > data.visitors;
  async function saveMarker(e) {
    e.preventDefault();
    if (!data || saving) return;
    setSaving(true);
    setSaveStatus('');
    try {
      const response = await fetch('/api/admin/hourly-conversion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: data.date, time: changeTime, label: description }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save that marker.');
      setAdding(false);
      setDescription('');
      setOpenHour(Math.floor(Date.parse(result.change.at) / 3600000) * 3600000);
      setSaveStatus('Change marked.');
      setRevision(value => value + 1);
    } catch (err) {
      setSaveStatus(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="hourly-conversion-title" className="hourly-conversion">
      <div className="hc-header">
        <div>
          <h2 id="hourly-conversion-title">Conversion by hour</h2>
          <p>Visitors who purchased that day, grouped by the hour they first visited. Pacific time.</p>
        </div>
        <select aria-label="Hourly conversion date" value={date} disabled={saving} onChange={(e) => {
          setDate(e.target.value); setChangeTime(''); setData(null); setError(''); setShowAll(Boolean(e.target.value));
          setOpenHour(null); setAdding(false); setDescription(''); setSaveStatus('');
        }}>
          <option value="">Today{dates[0] ? ' · ' + dateLabel(dates[0]) : ''}</option>
          {dates.slice(1).map(d => <option key={d} value={d}>{dateLabel(d)}</option>)}
        </select>
      </div>
      {error && <p role="status">{error}{data ? ' Showing the last refresh.' : ''}</p>}
      {!data && !error && <p role="status">Loading hourly conversion…</p>}
      {data && (
        <>
          <div className="hc-summary">
            <span><strong>{pct(data.rate)}</strong> for {dateLabel(shownDate)}</span>
            <span>{data.purchased} purchased / {data.visitors} tracked visitors</span>
          </div>
          {(hasCoverageGap || data.unmatchedOrders > 0) && <p className="hc-note">
            {hasCoverageGap && `Hourly records cover ${data.visitors} of ${data.trackedVisitors} dashboard visitors for this date. `}
            {data.unmatchedOrders > 0 && `${data.unmatchedOrders} ${data.unmatchedOrders === 1 ? 'order couldn’t be linked' : 'orders couldn’t be linked'} to a tracked visit that day.`}
          </p>}
          {!data.repeatedHour && (
            <div className="hc-compare">
              <label htmlFor="hourly-change-time">Compare before and after a site change <small>(optional)</small></label>
              <input id="hourly-change-time" type="time" value={changeTime} disabled={saving} onChange={e => { setChangeTime(e.target.value); setSaveStatus(''); }} aria-label="Site change time, Pacific" />
              {changeTime && !adding && <button type="button" className="hc-action" onClick={() => { setAdding(true); setSaveStatus(''); }}>Mark this time</button>}
              {adding && <form className="hc-marker-form" onSubmit={saveMarker}>
                <label htmlFor="hourly-change-label">What changed?</label>
                <input id="hourly-change-label" placeholder="e.g. Free shipping over $50" value={description} onChange={e=>setDescription(e.target.value)} maxLength={120} required />
                <button type="submit" disabled={saving || !changeTime || !description.trim()}>Save marker</button>
                <button type="button" className="hc-action" disabled={saving} onClick={() => { setAdding(false); setSaveStatus(''); }}>Cancel</button>
              </form>}
              {saveStatus && <p role="status">{saveStatus}</p>}
              {comparison && <div className="hc-sides">
                {[[comparison.before, 'Before'], [comparison.after, 'After']].map(([side, label]) => (
                  <div key={label}><strong>{label}: {pct(side.rate)}</strong><span>{side.purchased} of {side.visitors} visitors</span></div>
                ))}
              </div>}
              {comparison && <p>Groups are based on first-visit time, not when shoppers paid. This comparison isn’t an A/B test.</p>}
            </div>
          )}
          {hours.some(row => row.changes?.length) && <p className="hc-legend"><span className="hc-dot" aria-hidden="true" /> Significant site change. Select a dot to see what changed.</p>}
          <table id="hourly-conversion-rows">
            <caption className="hc-sr-only">Hourly purchase conversion, newest hour first</caption>
            <thead><tr><th scope="col">Hour</th><th scope="col">Conversion</th><th scope="col">Bought / visits</th></tr></thead>
            <tbody>
              {shownHours.map(row => (
                <React.Fragment key={row.start}>
                  <tr>
                    <th scope="row">
                      <div className="hc-hour">
                        <span>{row.label}{row.inProgress && <small> So far</small>}</span>
                        {row.changes?.length > 0 && <button
                          type="button" className="hc-dot-button" aria-expanded={openHour === row.start}
                          aria-label={`Site changes at ${row.label}`} title={row.changes.map(change => change.label).join('; ')}
                          onClick={() => {
                            const opening = openHour !== row.start;
                            setOpenHour(opening ? row.start : null);
                            if (opening && row.changes.length === 1 && !data.repeatedHour) setChangeTime(row.changes[0].time);
                          }}>
                          <span className="hc-dot" aria-hidden="true" />
                        </button>}
                      </div>
                    </th>
                    <td><div className="hc-rate"><span>{pct(row.rate)}</span><span aria-hidden="true" className="hc-track">
                      <span style={{ width: `${100 * (row.rate || 0) / max}%` }} />
                    </span></div></td>
                    <td>{row.purchased} / {row.visitors}</td>
                  </tr>
                  {openHour === row.start && row.changes?.length > 0 && <tr>
                    <td colSpan={3} className="hc-details">
                      <ul>
                        {row.changes.map(change => <li key={change.at + change.label}>
                          <span><strong>{markerTime(change.at)}</strong> · {change.label}</span>
                          {!data.repeatedHour && row.changes.length > 1 && <button type="button" className="hc-action" onClick={() => setChangeTime(change.time)}>Compare</button>}
                        </li>)}
                      </ul>
                    </td>
                  </tr>}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          {(hours.length > shownHours.length || (showAll && hours.length > 8)) && <button type="button" className="hc-more" aria-expanded={showAll} aria-controls="hourly-conversion-rows" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show recent and marked hours' : `Show all ${hours.length} hours`}
          </button>}
          <p className="hc-note">Hours with no tracked visitors show a dash. A few visits can swing the rate; check the counts before calling a lift.</p>
        </>
      )}
      <style jsx>{`
        .hourly-conversion { background: ${T.white}; border-radius: ${T.radius}px; box-shadow: ${T.shadow}; padding: 20px 24px; margin-bottom: 20px; color: ${T.ink}; }
        .hc-header { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
        h2 { font-size: 20px; line-height: 1.2; margin: 0 0 5px; font-weight: 600; }
        p, small { color: ${T.soft}; }
        p { font-size: 13px; margin: 0; line-height: 1.45; }
        select, input { font: inherit; font-size: 13px; height: 36px; box-sizing: border-box; border: 1px solid #d1d1d1; border-radius: 8px; padding: 0 8px; background: ${T.white}; color: ${T.ink}; }
        .hc-summary { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 16px; margin: 14px 0 4px; font-size: 14px; }
        .hc-summary strong { font-size: 27px; letter-spacing: -.04em; }
        .hc-compare { background: ${T.paper}; border-radius: 8px; padding: 10px; margin: 14px 0; display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; }
        .hc-compare label { font-size: 13px; font-weight: 600; }
        .hc-compare input { min-width: 110px; }
        .hc-sides { flex: 1 0 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); font-size: 13px; gap: 10px; }
        .hc-sides span { display: block; margin-top: 2px; color: ${T.soft}; }
        table { border-collapse: collapse; width: 100%; text-align: left; font-size: 13px; }
        th, td { border-bottom: 1px solid ${T.line}; padding: 7px 6px; }
        th { font-weight: 500; }
        th:last-child, td:last-child { text-align: right; white-space: nowrap; }
        th[scope="row"] { width: 31%; }
        .hc-rate { display: flex; gap: 7px; align-items: center; font-variant-numeric: tabular-nums; }
        .hc-rate > span:first-child { min-width: 39px; }
        .hc-track { flex: 1; display: block; height: 6px; border-radius: 8px; background: #e8e8e8; overflow: hidden; }
        .hc-track > span { display: block; height: 100%; background: ${T.ink}; }
        .hc-hour { display: flex; align-items: center; gap: 2px; }
        .hc-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: #178246; flex: 0 0 auto; }
        .hc-dot-button { border: 0; background: transparent; display: inline-grid; place-items: center; width: 29px; height: 27px; border-radius: 7px; padding: 0; cursor: pointer; flex: 0 0 29px; }
        .hc-dot-button:hover, .hc-dot-button[aria-expanded="true"] { background: #e8f5eb; }
        .hc-dot-button:focus-visible { outline: 2px solid #178246; }
        .hc-legend { display: flex; align-items: center; gap: 7px; margin: 8px 0; }
        .hc-details { background: #f0f8f2; text-align: left !important; white-space: normal !important; }
        .hc-details ul { list-style: none; margin: 0; padding: 4px 5px; }
        .hc-details li { display: flex; align-items: baseline; justify-content: space-between; gap: 4px 12px; flex-wrap: wrap; padding: 4px 0; }
        .hc-action { border: 0; background: transparent; font: inherit; font-size: 13px; font-weight: 600; color: inherit; text-decoration: underline; cursor: pointer; padding: 4px 0; }
        .hc-marker-form { display: flex; flex: 1 0 100%; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
        .hc-marker-form input { flex: 1; min-width: 150px; }
        .hc-marker-form button[type="submit"] { border: 0; border-radius: 6px; padding: 7px 10px; background: #178246; color: #fff; font: inherit; font-size: 13px; cursor: pointer; }
        .hc-marker-form button:disabled { opacity: .55; cursor: default; }
        .hc-more { background: none; border: 0; color: inherit; font: inherit; font-size: 13px; font-weight: 600; margin-top: 9px; padding: 5px 0; cursor: pointer; text-decoration: underline; }
        .hc-note { margin-top: 8px; }
        .hc-sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0,0,0,0); }
        @media (max-width: 500px) { .hourly-conversion { padding: 16px 13px; } th,td { padding-inline: 3px; } th small { display: block; } }
      `}</style>
    </section>
  );
}
