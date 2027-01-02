/**
 * Shareable flight URLs.
 *
 * Route links carry the departure as a UTC instant, marked with a trailing Z:
 *   /flight/MXP-JFK/2027-01-15/1300Z
 *
 * Links made before v1.0.6 have no Z. Their time was written in the sender's
 * own timezone, which the link didn't record, so they are still read in the
 * viewer's timezone, exactly as before.
 *
 * Flight-number links (/flight/AF80/2027-01-15/1300) have always been UTC, with
 * or without the Z.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3])([0-5]\d)(Z?)$/i

/**
 * Build the path of a route link.
 *
 * @param {string} from - Departure IATA code
 * @param {string} to - Arrival IATA code
 * @param {Date} departureTime
 * @returns {string}
 */
export function buildRoutePath(from, to, departureTime) {
  const [date, time] = departureTime.toISOString().split('T')
  return `/flight/${from}-${to}/${date}/${time.slice(0, 5).replace(':', '')}Z`
}

/**
 * Read the departure time out of a link.
 *
 * @param {string} date - YYYY-MM-DD
 * @param {string} time - HHmm or HHmmZ
 * @param {object} [options]
 * @param {boolean} [options.assumeUtc=false] - Treat a time without Z as UTC
 *   (flight-number links) instead of the viewer's timezone (old route links)
 * @returns {Date | null} null when the date or time isn't valid
 */
export function parseUrlDeparture(date, time, { assumeUtc = false } = {}) {
  if (!DATE_RE.test(date ?? '')) return null
  const match = TIME_RE.exec(time ?? '')
  if (!match) return null

  const [, hours, minutes, z] = match
  const parsed = new Date(`${date}T${hours}:${minutes}:00${z || assumeUtc ? 'Z' : ''}`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}
