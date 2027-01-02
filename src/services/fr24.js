const flightCache = new Map();
const routeCache = new Map();

/**
 * The latest completed flight with this number, and the path it flew.
 *
 * @param {string} flightNumber
 * @param {string} [route] - "MXP-JFK", when it was picked from the flights of a route
 */
export async function lookupFlight(flightNumber, route = '') {
  const flight = flightNumber.replace(/\s+/g, '').toUpperCase();
  const key = `${flight} ${route}`;

  // Check in-memory session cache (null is a cached "not found")
  if (flightCache.has(key)) return flightCache.get(key);

  const res = await fetch(`/api/flight-lookup?${new URLSearchParams({ flight, ...(route && { route }) })}`);
  if (!res.ok) {
    // The server rejects malformed flight numbers with 400; surface that as "not found".
    if (res.status === 400) {
      flightCache.set(key, null);
      return null;
    }
    if (res.status === 429) throw new Error('rate_limited');
    if (res.status >= 500) throw new Error('server_error');
    throw new Error('request_failed');
  }
  const json = await res.json();
  const data = json.data ?? null;

  // Cache the result (even null, to avoid repeated lookups for nonexistent flights)
  flightCache.set(key, data);

  return data;
}

/**
 * The flights flown from one airport to another in the last 14 days, one entry per flight number.
 *
 * @param {string} from - IATA code
 * @param {string} to - IATA code
 * @returns {Promise<Array<{ flight: string, takeoff: string, durationMins: number }>>}
 *   takeoff is the latest one, in UTC. Empty when nobody flies the route directly.
 */
export async function findRouteFlights(from, to) {
  const key = `${from}-${to}`;
  if (routeCache.has(key)) return routeCache.get(key);

  const res = await fetch(`/api/route-flights?from=${from}&to=${to}`);
  if (!res.ok) throw new Error(res.status === 429 ? 'rate_limited' : 'request_failed');
  const { flights } = await res.json();

  routeCache.set(key, flights);
  return flights;
}
