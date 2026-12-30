import {
  SUMMARY_CREDITS, cacheGet, cacheSet, callFr24, clientIp,
  isoUtc, normaliseFlight, normaliseRoute, reserveCredits, routeKey, toMs,
} from './_fr24.js';

// FR24 charges for every flight in the answer, so this is what caps the price of a list.
// On a busy route it covers a day or two, on the others the full 14 days.
const LIST_LIMIT   = 20;
const LIST_CREDITS = LIST_LIMIT * SUMMARY_CREDITS;
const LIST_DAYS    = 14; // the longest FR24 allows

const DAY_S = 24 * 60 * 60;

// The same numbers fly at about the same times week after week, so a list is used for a week
// before a new one is asked for. If that fails the old one still serves, up to the 30 days
// FR24 allows its data to be kept.
const FRESH_S     = 7 * DAY_S;
const KEEP_S      = 30 * DAY_S;
const NONE_KEEP_S = DAY_S; // an empty list is tried again the next day

// Keeps the fields flight-lookup.js needs to find the path of a picked flight
async function listOnFr24(route) {
  const now = new Date();
  const summary = await callFr24('/flight-summary/light', {
    routes:               route,
    flight_datetime_from: isoUtc(new Date(now.getTime() - LIST_DAYS * DAY_S * 1000)),
    flight_datetime_to:   isoUtc(now),
    sort:                 'desc',
    limit:                String(LIST_LIMIT),
  }, LIST_CREDITS);
  if (summary.error) return summary;

  // One entry per number, the latest. Without a number, a landing or on a diversion, a flight
  // can't stand for the route.
  const flights = new Map();
  for (const f of summary.data?.data ?? []) {
    const flight = normaliseFlight(f.flight);
    const isDiverted = f.dest_icao_actual && f.dest_icao_actual !== f.dest_icao;
    if (!flight || flights.has(flight) || !f.flight_ended || !f.datetime_takeoff || !f.datetime_landed || isDiverted) continue;
    flights.set(flight, {
      fr24_id:          f.fr24_id,
      flight,
      callsign:         f.callsign,
      type:             f.type,
      reg:              f.reg,
      orig_icao:        f.orig_icao,
      dest_icao:        f.dest_icao,
      dest_icao_actual: f.dest_icao_actual,
      datetime_takeoff: f.datetime_takeoff,
      datetime_landed:  f.datetime_landed,
    });
  }
  return { credits: summary.credits, flights: [...flights.values()] };
}

const toClient = ({ flights }) => ({
  flights: flights.map(f => ({
    flight:       f.flight,
    takeoff:      new Date(toMs(f.datetime_takeoff)).toISOString(),
    durationMins: Math.round((toMs(f.datetime_landed) - toMs(f.datetime_takeoff)) / 60_000),
  })),
});

/** The flights from one airport to another in the last 14 days: /api/route-flights?from=MXP&to=JFK */
export default async function handler(req, res) {
  const route = normaliseRoute(`${req.query?.from}-${req.query?.to}`);
  if (!route) return res.status(400).json({ error: 'invalid_route' });

  const saved = await cacheGet(routeKey(route));
  if (saved && Date.now() - saved.savedAt < FRESH_S * 1000) return res.status(200).json(toClient(saved));

  const settleCredits = await reserveCredits(clientIp(req), LIST_CREDITS);
  if (!settleCredits) {
    return saved ? res.status(200).json(toClient(saved)) : res.status(429).json({ error: 'rate_limited' });
  }

  const { flights, error, credits } = await listOnFr24(route);
  await settleCredits(credits);
  if (error) {
    return saved ? res.status(200).json(toClient(saved)) : res.status(error.status).json(error.body);
  }

  const list = { savedAt: Date.now(), flights };
  await cacheSet(routeKey(route), list, flights.length > 0 ? KEEP_S : NONE_KEEP_S);
  return res.status(200).json(toClient(list));
}
