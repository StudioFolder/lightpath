import { distanceKm } from './geoUtils.js'
import { dayOfYear } from './auroraUtils.js'
import { GRID, STEP, ZERO, JANUARY, JULY } from './windTable.js'

// How long an estimated flight takes: along the great circle, through the average wind of that time of
// year. Recorded flights never come here, they have their own times. Detours are left out, so a flight
// that goes around Russia takes longer than this.
//
// The four numbers below are fitted to recorded flights: 486,000 in the United States (310 routes, by
// month, 2013 and 2014) and Flightradar24's averages for 25 long ones. In the United States half come out
// within 3 minutes and 95% within 11; on the longest flights in the world, half within 25.
const CLIMB_AND_DESCENT_HOURS = 15 / 60      // added to a flight that is at cruising speed all the way
const SPEED = { short: 818, long: 885 }      // km/h through the air. Long-haul planes are faster
const SHORT = 3000, LONG = 8000              // km, and in between the speed is in between
const SHARE = 0.92                           // of the wind in the table, which is that at 12 km: most planes fly a little lower

const STRETCHES = 24                         // the wind is read in the middle of each
const COLUMNS = 360 / GRID, ROWS = 180 / GRID
const RAD = Math.PI / 180

/** The wind at a place in km/h, between the four values around it. */
function read(map, lat, lon) {
  const y = (90 - lat) / GRID, x = (lon + 540) % 360 / GRID
  const row = Math.min(ROWS - 1, Math.floor(y)), column = Math.floor(x), down = y - row, right = x - column
  const at = (r, c) => (map[r].charCodeAt(c % COLUMNS) - ZERO) * STEP
  return (at(row, column) * (1 - right) + at(row, column + 1) * right) * (1 - down)
    + (at(row + 1, column) * (1 - right) + at(row + 1, column + 1) * right) * down
}

const onSphere = ({ lat, lon }) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)]

/**
 * How long a flight along the great circle is estimated to spend in the air.
 *
 * @param {{ lat: number, lon: number }} from
 * @param {{ lat: number, lon: number }} to
 * @param {string | number | Date} departure - for the season: the winds are strongest in winter
 * @returns {number} hours
 */
export function estimateFlightHours(from, to, departure) {
  const km = distanceKm(from, to)
  const speed = SPEED.short + (SPEED.long - SPEED.short) * Math.min(1, Math.max(0, (km - SHORT) / (LONG - SHORT)))
  const a = onSphere(from), b = onSphere(to), angle = km / 6371, sine = Math.sin(angle)
  if (sine < 1e-6) return CLIMB_AND_DESCENT_HOURS + km / speed      // no single way there

  const july = (1 - Math.cos((dayOfYear(new Date(departure).getTime()) - 15) / 365.25 * 2 * Math.PI)) / 2      // 0 in the middle of January, 1 in that of July
  let hours = CLIMB_AND_DESCENT_HOURS
  for (let i = 0; i < STRETCHES; i++) {
    const done = (i + 0.5) / STRETCHES * angle, left = angle - done
    const [x, y, z] = a.map((_, k) => (Math.sin(left) * a[k] + Math.sin(done) * b[k]) / sine)
    const [aheadX, aheadY, aheadZ] = a.map((_, k) => (Math.cos(done) * b[k] - Math.cos(left) * a[k]) / sine)
    const lat = Math.asin(z), lon = Math.atan2(y, x)
    // Which way the plane goes, as shares of east and north
    const east = aheadY * Math.cos(lon) - aheadX * Math.sin(lon)
    const north = aheadZ * Math.cos(lat) - (aheadX * Math.cos(lon) + aheadY * Math.sin(lon)) * Math.sin(lat)
    const wind = (way) => SHARE * (read(JANUARY[way], lat / RAD, lon / RAD) * (1 - july) + read(JULY[way], lat / RAD, lon / RAD) * july)
    const toEast = wind('east'), toNorth = wind('north')
    const tail = toEast * east + toNorth * north, side = toNorth * east - toEast * north
    hours += km / STRETCHES / (Math.sqrt(speed * speed - side * side) + tail)      // against a wind from the side, the plane points into it
  }
  return hours
}
