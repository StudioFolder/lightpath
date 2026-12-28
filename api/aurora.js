// How active the aurora was, is, or is expected to be on the days of a flight: the Kp index, 0 to 9, every 3 hours.
//
//   GET /api/aurora?from=2026-12-27&to=2026-12-28
//   { series: [{ time: 1798329600000, kp: 1.33, kind: 'measured' | 'estimated' | 'forecast', source: 'NOAA' }] }
//
// Measured values come from GFZ Potsdam (since 1932, CC BY 4.0). Today's estimates and the forecast for the
// next three days come from NOAA. Nothing is stored in Redis: Vercel's network keeps the answers for a while.

const GFZ_URL  = 'https://kp.gfz.de/app/json/';
const NOAA_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';

const HOUR_MS     = 60 * 60 * 1000;
const DAY_MS      = 24 * HOUR_MS;
const INTERVAL_MS = 3 * HOUR_MS;
const NOAA_PAST_DAYS = 7;
const MAX_DAYS       = 4;
const FIRST_DAY      = Date.UTC(1932, 0, 1);
const TIMEOUT_MS     = 6000;

const CURRENT_TTL_S = 10 * 60;            // estimates and forecasts change through the day
const PAST_TTL_S    = 24 * 60 * 60;       // measured values are still revised slightly at first
const FAILED_TTL_S  = 60;

const NOAA_KINDS = { observed: 'measured', estimated: 'estimated', predicted: 'forecast' };

const isKp = (kp) => Number.isFinite(kp) && kp >= 0 && kp <= 9;

function parseDay(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? '')) return null;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

async function fetchGfz(startMs, endMs, now) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
  const data = await getJson(`${GFZ_URL}?${new URLSearchParams({ start: iso(startMs), end: iso(endMs), index: 'Kp' })}`);
  return data.datetime
    .map((time, i) => ({ time: Date.parse(time), kp: data.Kp[i], kind: 'measured', source: 'GFZ Potsdam' }))
    .filter((row) => isKp(row.kp) && row.time + INTERVAL_MS <= now);      // the interval we are in is only partly measured
}

async function fetchNoaa() {
  const data = await getJson(NOAA_URL);
  return data
    .map((row) => ({ time: Date.parse(`${row.time_tag}Z`), kp: Number(row.kp), kind: NOAA_KINDS[row.observed], source: 'NOAA' }))
    .filter((row) => row.kind && isKp(row.kp) && Number.isFinite(row.time));
}

export default async function handler(req, res) {
  const from = parseDay(req.query?.from);
  const to   = parseDay(req.query?.to);
  if (from === null || to === null || from < FIRST_DAY || to < from || to - from >= MAX_DAYS * DAY_MS) {
    return res.status(400).json({ error: 'invalid_dates' });
  }

  const now   = Date.now();
  const until = to + DAY_MS - 1;
  const isPast = until < now;

  // NOAA's list also covers the past week, so it can stand in for GFZ there
  const [gfz, noaa] = await Promise.allSettled([
    from < now ? fetchGfz(from, Math.min(until, now), now) : [],
    from > now - NOAA_PAST_DAYS * DAY_MS ? fetchNoaa() : [],
  ]);
  const failed = [gfz, noaa].filter((result) => result.status === 'rejected');
  failed.forEach((result) => console.error('[aurora]', result.reason?.message));
  if (failed.length === 2) return res.status(502).json({ error: 'request_failed' });

  const byTime = new Map();
  for (const row of [...(noaa.value ?? []), ...(gfz.value ?? [])]) {      // GFZ last: its measured values win
    if (row.time >= from && row.time <= until) byTime.set(row.time, row);
  }
  const series = [...byTime.values()].sort((a, b) => a.time - b.time);

  const ttl = failed.length > 0 ? FAILED_TTL_S : isPast ? PAST_TTL_S : CURRENT_TTL_S;
  res.setHeader('Cache-Control', `public, max-age=60, s-maxage=${ttl}, stale-while-revalidate=${ttl}`);
  return res.status(200).json({ series });
}
