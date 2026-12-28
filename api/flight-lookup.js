import { Redis } from '@upstash/redis';
import { trackToPath } from './_track.js';

const FR24_BASE = 'https://fr24api.flightradar24.com/api';

// Matches what FlightInputPanel can emit: a 2-char IATA code (may contain one
// digit, e.g. 9G, A3) or a 3-letter ICAO code, then 1–4 digits and an optional
// suffix letter.
const FLIGHT_RE = /^(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})\d{1,4}[A-Z]?$/;

const FOUND_TTL_S     = 30 * 24 * 60 * 60; // 30 days
const NOT_FOUND_TTL_S = 6 * 60 * 60;       // 6 hours

const IP_LIMIT_PER_HOUR = 20;
const IP_WINDOW_S       = 60 * 60;
const DAY_WINDOW_S      = 24 * 60 * 60;

// FR24 charges per record returned: 2 credits per flight summary, 40 per track.
// The limit is per UTC day. 31 days at the default stay under the 333,000 monthly
// credits of the Essential plan; on Explorer (30,000) set it to about 900.
const FR24_DAILY_CREDITS = Number.parseInt(process.env.FR24_DAILY_CREDITS, 10) || 10_000;
const SUMMARY_CREDITS    = 2;
const TRACK_CREDITS      = 40;
const SUMMARY_LIMIT      = 2;
const LOOKUP_CREDITS     = SUMMARY_LIMIT * SUMMARY_CREDITS + TRACK_CREDITS;

const redis = process.env.KV_REST_API_URL
  ? new Redis({
      url: process.env.KV_REST_API_URL,
      token: process.env.KV_REST_API_TOKEN,
    })
  : null;

const FR24_HEADERS = {
  Authorization:    `Bearer ${process.env.FR24_API_TOKEN}`,
  'Accept-Version': 'v1',
  Accept:           'application/json',
};

function isoUtc(date) {
  return date.toISOString().slice(0, 19);
}

function toMs(ts) {
  if (typeof ts === 'number') return ts < 1e12 ? ts * 1000 : ts;
  return new Date(ts).getTime();
}

function normaliseFlight(raw) {
  if (typeof raw !== 'string') return null;
  const flight = raw.replace(/\s+/g, '').toUpperCase();
  return FLIGHT_RE.test(flight) ? flight : null;
}

function clientIp(req) {
  const xff = req.headers?.['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0].trim();
  return first || req.socket?.remoteAddress || 'unknown';
}

// INCR a windowed counter and set its TTL on first hit. Returns the new count.
async function bump(key, windowS) {
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, windowS);
  return count;
}

// Set the most a lookup can cost aside before calling FR24, so simultaneous
// lookups can't overshoot the daily limit. Only called for uncached lookups.
// Returns null when the caller may not hit FR24, otherwise a function that
// replaces the reserved amount with what was really spent.
// If Redis is unavailable the limits are skipped rather than failing the lookup.
async function reserveCredits(ip) {
  const unlimited = async () => {};
  if (!redis) return unlimited;
  try {
    const nowS = Math.floor(Date.now() / 1000);
    const ipKey = `rl:ip:${ip}:${Math.floor(nowS / IP_WINDOW_S)}`;
    if ((await bump(ipKey, IP_WINDOW_S)) > IP_LIMIT_PER_HOUR) return null;

    const dayKey = `credits:fr24:${new Date().toISOString().slice(0, 10)}`;
    const settle = async (spent) => {
      try {
        await redis.incrby(dayKey, spent - LOOKUP_CREDITS);
      } catch {
        // The reservation stays in place: counted high rather than low
      }
    };

    const total = await redis.incrby(dayKey, LOOKUP_CREDITS);
    if (total === LOOKUP_CREDITS) await redis.expire(dayKey, DAY_WINDOW_S);
    if (total > FR24_DAILY_CREDITS) {
      await settle(0);
      return null;
    }
    return settle;
  } catch {
    return unlimited;
  }
}

async function cacheSet(key, value, ttlS) {
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlS });
  } catch {
    // Cache write failed — non-critical
  }
}

// Call an FR24 endpoint. Returns { data, credits } or { error, credits }, where
// error is { status, body } as the client should receive it.
async function callFr24(path, params, fallbackCredits) {
  let res;
  try {
    res = await fetch(`${FR24_BASE}${path}?${new URLSearchParams(params)}`, { headers: FR24_HEADERS });
  } catch (err) {
    return { credits: 0, error: { status: 502, body: { error: 'Failed to reach FR24 API', detail: err.message } } };
  }

  // FR24 reports what each call cost
  const header = Number.parseInt(res.headers.get('x-fr24-credits-consumed'), 10);
  const credits = Number.isFinite(header) ? header : (res.ok ? fallbackCredits : 0);

  if (res.status === 429 || res.status === 403) {
    return { credits, error: { status: 429, body: { error: 'rate_limited' } } };
  }
  if (res.status !== 200) {
    return { credits, error: { status: res.status, body: { error: 'request_failed' } } };
  }
  return { credits, data: await res.json() };
}

// Find the last completed flight with this number and the path it flew.
// Returns { data, credits } (data is null when there is no such flight) or { error, credits }.
async function lookupOnFr24(flight) {
  // Step 1: Flight Summary Light
  const now  = new Date();
  const from = new Date(now);
  from.setDate(from.getDate() - 14);

  const summary = await callFr24('/flight-summary/light', {
    flights:              flight,
    flight_datetime_from: isoUtc(from),
    flight_datetime_to:   isoUtc(now),
    sort:                 'desc',
    limit:                String(SUMMARY_LIMIT),
  }, SUMMARY_LIMIT * SUMMARY_CREDITS);
  if (summary.error) return summary;

  const completed = (summary.data?.data ?? []).find(f => f.flight_ended === true);
  if (!completed) return { data: null, credits: summary.credits };

  // Step 2: Flight Tracks
  const tracks = await callFr24('/flight-tracks', { flight_id: completed.fr24_id }, TRACK_CREDITS);
  const credits = summary.credits + tracks.credits;
  if (tracks.error) return { ...tracks, credits };

  const track = tracks.data?.[0]?.tracks ?? [];
  const { path, totalDurationMs } = trackToPath(track, completed.datetime_takeoff, completed.datetime_landed);

  // Extract typical departure time as "HH:MM" from datetime_takeoff (UTC)
  let typicalDepartureTimeUtc = null;
  if (completed.datetime_takeoff) {
    const takeoff = new Date(toMs(completed.datetime_takeoff));
    const hh = String(takeoff.getUTCHours()).padStart(2, '0');
    const mm = String(takeoff.getUTCMinutes()).padStart(2, '0');
    typicalDepartureTimeUtc = `${hh}:${mm}`;
  }

  return {
    credits,
    data: {
      summary: {
        flight:           completed.flight,
        orig_icao:        completed.orig_icao,
        dest_icao:        completed.dest_icao,
        dest_icao_actual: completed.dest_icao_actual,
        type:             completed.type,
        reg:              completed.reg,
        callsign:         completed.callsign,
      },
      path,
      totalDurationMs,
      typicalDepartureTimeUtc,
    },
  };
}

export default async function handler(req, res) {
  const flight = normaliseFlight(req.query?.flight);
  if (!flight) {
    return res.status(400).json({ error: 'invalid_flight' });
  }

  // Cached paths are already smoothed: change the number when the settings in
  // _track.js change, or flights looked up before keep their old shape. Entries
  // under older names expire by themselves within 30 days.
  const key = `track2:${flight}`;

  if (redis) {
    try {
      const cached = await redis.get(key);
      if (cached) {
        const data = cached.notFound ? null : cached;
        return res.status(200).json({ data, cached: true });
      }
    } catch {
      // Cache read failed — fall through to FR24
    }
  }

  const settleCredits = await reserveCredits(clientIp(req));
  if (!settleCredits) {
    return res.status(429).json({ error: 'rate_limited' });
  }

  const { data, error, credits } = await lookupOnFr24(flight);
  await settleCredits(credits);

  if (error) return res.status(error.status).json(error.body);

  if (!data) {
    await cacheSet(key, { notFound: true }, NOT_FOUND_TTL_S);
  } else {
    // A flight without a usable path may just not be processed yet: try again later
    await cacheSet(key, data, data.path.length > 0 ? FOUND_TTL_S : NOT_FOUND_TTL_S);
  }

  return res.status(200).json({ data, cached: false });
}
