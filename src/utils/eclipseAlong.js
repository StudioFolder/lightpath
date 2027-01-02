import * as THREE from 'three'
import { latLonOf, placesAlong } from './flightScene.js'
import { ephemerisHours, evaluateElements, findActiveEclipse, findContacts, getLocalCircumstances } from './eclipseUtils.js'

// A solar eclipse as it is seen along a flight: when the sun is covered, how much, and by which side of
// the moon. The path (flightScene.js) and the tip along it (pathReading.js) are both drawn from this.

const CRUISE_M = 11_000         // all the way: on the climb and the descent the shadow is at most some 10 km away from there
const SAMPLES = 2400            // places where the beginning and the end are looked for
const LEAST = 0.005             // less of the sun than this isn't worth telling
const D2R = Math.PI / 180

/**
 * @param {object} route - from layOut
 * @returns {{
 *   kind: 'total' | 'annular' | 'partial',
 *   most: { u: number, minutes: number, covered: number },
 *   central: { u: number[], minutes: number[] } | null,
 *   sunAt: (u: number) => { covered: number, isTotal: boolean, moon: { x: number, y: number, size: number } },
 * } | null} null if the sun isn't covered. u is the share of the path, minutes are since take-off; central is where
 *   totality, or the ring, starts and ends. moon is in radii of the sun, from its middle, as seen from a window: y is up
 */
export function seeEclipseAlong(route) {
  const { leaves, lasts, pointAt, shareAt, placeAt } = route
  const eclipse = [leaves, leaves + lasts / 2, leaves + lasts].map(ms => findActiveEclipse(new Date(ms))).find(Boolean)
  if (!eclipse) return null

  const { c2, c3, maximum } = findContacts(eclipse, placesAlong(route, SAMPLES).map(place => ({ ...place, heightM: CRUISE_M })))
  if (!maximum || maximum.obscuration < LEAST) return null
  const minutesAt = (date) => (date.getTime() - leaves) / 60_000, placeOf = (date) => placeAt((date.getTime() - leaves) / lasts)
  const point = new THREE.Vector3()

  return {
    kind: c2 && c3 ? maximum.phase : 'partial',
    most: { u: placeOf(maximum.time), minutes: minutesAt(maximum.time), covered: maximum.obscuration },
    central: c2 && c3 ? { u: [placeOf(c2), placeOf(c3)], minutes: [minutesAt(c2), minutesAt(c3)] } : null,

    sunAt(u) {
      const { lat, lon } = latLonOf(pointAt(u, point)), time = new Date(leaves + shareAt(u) * lasts)
      const { u: east, v: north, L1, L2, obscuration, phase } = getLocalCircumstances(eclipse, lat, lon, CRUISE_M, time)
      if (phase === 'none') return { covered: 0, isTotal: false, moon: { x: 0, y: 9, size: 1 } }
      // The moon is east and north of the sun by this much. From celestial north to straight up it is a turn of q;
      // facing the sun with north up, east is on the left
      const { d, mu } = evaluateElements(eclipse, ephemerisHours(eclipse, time))
      const phi = lat * D2R, dec = d * D2R, hour = (mu + lon - 0.00417807 * eclipse.deltaT) * D2R
      const q = Math.atan2(Math.sin(hour), Math.tan(phi) * Math.cos(dec) - Math.sin(dec) * Math.cos(hour))
      const turn = Math.atan2(east, north) - q, away = 2 * Math.hypot(east, north) / (L1 + L2)
      return { covered: obscuration, isTotal: phase === 'total', moon: { x: -Math.sin(turn) * away, y: Math.cos(turn) * away, size: (L1 - L2) / (L1 + L2) } }
    },
  }
}

/** How light it looks with so much of the sun covered: the eye hardly notices the first half. The same as in LINE_FRAGMENT of flightScene.js. */
export const lightLeft = (covered) => Math.cbrt(Math.max(0, 1 - covered))
