// What the two FR24 endpoints share: saved answers, limits and the calls themselves.
// The leading underscore keeps Vercel from publishing this file as an endpoint.
import { Redis } from '@upstash/redis';

const FR24_BASE = 'https://fr24api.flightradar24.com/api';

// Matches what FlightInputPanel can emit: a 2-char IATA code (may contain one
// digit, e.g. 9G, A3) or a 3-letter ICAO code, then 1–4 digits and an optional
// suffix letter.
const FLIGHT_RE = /^(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})\d{1,4}[A-Z]?$/;

// New lookups and lists from one IP address. Saved answers don't count
const IP_LIMIT_PER_HOUR = 20;
const IP_LIMIT_PER_DAY  = 60;
const IP_WINDOW_S       = 60 * 60;
const DAY_WINDOW_S      = 24 * 60 * 60;

// FR24 charges per record returned: 2 credits per flight summary, 40 per track.
// The limit is per UTC day. 31 days at the default stay under the 333,000 monthly
// credits of the Essential plan; on Explorer (30,000) set it to about 900.
const FR24_DAILY_CREDITS = Number.parseInt(process.env.FR24_DAILY_CREDITS, 10) || 10_000;
export const SUMMARY_CREDITS = 2;
export const TRACK_CREDITS   = 40;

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

export function isoUtc(date) {
  return date.toISOString().slice(0, 19);
}

export function toMs(ts) {
  if (typeof ts === 'number') return ts < 1e12 ? ts * 1000 : ts;
  return new Date(ts).getTime();
}

export function normaliseFlight(raw) {
  if (typeof raw !== 'string') return null;
  const flight = raw.replace(/\s+/g, '').toUpperCase();
  return FLIGHT_RE.test(flight) ? flight : null;
}

// "mxp-jfk" -> "MXP-JFK", null when it isn't a pair of airports
export function normaliseRoute(raw) {
  if (typeof raw !== 'string') return null;
  const route = raw.toUpperCase();
  return /^[A-Z]{3}-[A-Z]{3}$/.test(route) && route.slice(0, 3) !== route.slice(4) ? route : null;
}

// Where the flights between two airports are saved, in this direction only
export const routeKey = (route) => `route1:${route}`;

// Where the path of the last flight with a number is saved. Saved paths are already
// smoothed: change the number when the settings in _track.js change, or flights looked
// up before keep their old shape. Entries under older names expire by themselves within
// 30 days.
export const trackKey = (flight) => `track2:${flight}`;

export function clientIp(req) {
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

// Set the most a request can cost aside before calling FR24, so simultaneous
// lookups can't overshoot the daily limit. Only called when nothing is saved.
// Returns null when the caller may not hit FR24, otherwise a function that
// replaces the reserved amount with what was really spent.
// If Redis can't be reached there is no way to count, so the answer is no. Without
// Redis set up at all (no KV_REST_API_URL) there are no limits.
export async function reserveCredits(ip, amount) {
  if (!redis) return async () => {};
  try {
    const nowS = Math.floor(Date.now() / 1000);
    const today = new Date().toISOString().slice(0, 10);
    if ((await bump(`rl:ip:${ip}:${Math.floor(nowS / IP_WINDOW_S)}`, IP_WINDOW_S)) > IP_LIMIT_PER_HOUR) return null;
    if ((await bump(`rl:ip:${ip}:${today}`, DAY_WINDOW_S)) > IP_LIMIT_PER_DAY) return null;

    const dayKey = `credits:fr24:${today}`;
    const settle = async (spent) => {
      try {
        await redis.incrby(dayKey, spent - amount);
      } catch {
        // The reservation stays in place: counted high rather than low
      }
    };

    const total = await redis.incrby(dayKey, amount);
    if (total === amount) await redis.expire(dayKey, DAY_WINDOW_S);
    if (total > FR24_DAILY_CREDITS) {
      await settle(0);
      return null;
    }
    return settle;
  } catch {
    return null;
  }
}

// A saved answer, or null when there is none or Redis can't be reached
export async function cacheGet(key) {
  if (!redis) return null;
  try {
    return await redis.get(key);
  } catch {
    return null;
  }
}

export async function cacheSet(key, value, ttlS) {
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlS });
  } catch {
    // Cache write failed — non-critical
  }
}

// Call an FR24 endpoint. Returns { data, credits } or { error, credits }, where
// error is { status, body } as the client should receive it.
export async function callFr24(path, params, fallbackCredits) {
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
