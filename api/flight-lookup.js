import {
  SUMMARY_CREDITS, TRACK_CREDITS, cacheGet, cacheSet, callFr24, clientIp,
  isoUtc, normaliseFlight, normaliseRoute, reserveCredits, routeKey, toMs,
} from './_fr24.js';
import { trackToPath } from './_track.js';

const FOUND_TTL_S     = 30 * 24 * 60 * 60; // 30 days
const NOT_FOUND_TTL_S = 6 * 60 * 60;       // 6 hours

const SUMMARY_LIMIT  = 2;
const LOOKUP_CREDITS = SUMMARY_LIMIT * SUMMARY_CREDITS + TRACK_CREDITS;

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
  const result = await loadPath(completed);
  return { ...result, credits: summary.credits + result.credits };
}

// The path of a completed flight, given its flight summary.
// Returns { data, credits } or { error, credits }.
async function loadPath(completed) {
  const tracks = await callFr24('/flight-tracks', { flight_id: completed.fr24_id }, TRACK_CREDITS);
  if (tracks.error) return tracks;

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
    credits: tracks.credits,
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

  // Picked from the list of a route (see route-flights.js): then it has to be the flight
  // between those airports, because one number can cover several legs
  const route = normaliseRoute(req.query?.route);
  const listed = route && (await cacheGet(routeKey(route)))?.flights?.find(f => normaliseFlight(f.flight) === flight);

  // Cached paths are already smoothed: change the number when the settings in
  // _track.js change, or flights looked up before keep their old shape. Entries
  // under older names expire by themselves within 30 days.
  const latestKey = `track2:${flight}`;
  const key = listed ? `${latestKey}:${route}` : latestKey;

  let cached = await cacheGet(key);
  if (!cached && listed) {
    const latest = await cacheGet(latestKey);
    if (latest?.summary?.orig_icao === listed.orig_icao && latest.summary.dest_icao === listed.dest_icao) cached = latest;
  }
  if (cached) {
    return res.status(200).json({ data: cached.notFound ? null : cached, cached: true });
  }

  const settleCredits = await reserveCredits(clientIp(req), listed ? TRACK_CREDITS : LOOKUP_CREDITS);
  if (!settleCredits) {
    return res.status(429).json({ error: 'rate_limited' });
  }

  const { data, error, credits } = listed ? await loadPath(listed) : await lookupOnFr24(flight);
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
