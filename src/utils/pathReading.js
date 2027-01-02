import { latLonOf, ease } from './flightScene.js'
import { lightColour, paperColour } from './lightColours.js'
import { lightLeft } from './eclipseAlong.js'
import * as THREE from 'three'

// What there is at one place of a flight's path: the light, an eclipse, the moon, the aurora. The same values that the
// path, the moon's line and the aurora's strokes are drawn from, so the tip and the picture always agree.

const _place = new THREE.Vector3(), _heading = new THREE.Vector3()
const RING = 0.004               // this near to a ring, as a share of the path, it is the sunset or the sunrise itself

/** 1 where the sun goes down, 0 where it comes up, as in createLine of flightScene.js. */
function eveningAt({ sunAngleAt, shareAt, lasts }, u) {
  const from = Math.max(0, u - 0.014), to = Math.min(1, u + 0.014), hours = (shareAt(to) - shareAt(from)) * lasts / 3_600_000
  return ease(0.5 + 0.5 * (sunAngleAt(to) - sunAngleAt(from)) / Math.max(hours, 1e-6))
}

/** A colour of the path as it is in the spotlight: the night is dark blue, and lighter there. The same as in LINE_FRAGMENT of flightScene.js. */
function inTheLight({ r, g, b }) {
  const most = Math.max(0.2, r, g, b)
  const [x, y, z] = [r, g, b].map(value => value + (value / most * 0.75 + 0.25 - value) * 0.7)
  return { r: x, g: y, b: z }
}

const css = ({ r, g, b }) => `rgb(${[r, g, b].map(value => Math.round(value * 255)).join(' ')})`

/**
 * @param {object} route - from layOut
 * @param {number} u - the place, as a share of the path
 * @param {object} [along]
 * @param {Array} [along.moon] - perPoint of computeMoonSummary
 * @param {Array} [along.aurora] - from seeAuroraAlong
 * @param {object | null} [along.eclipse] - from seeEclipseAlong
 */
export function readPath(route, u, { moon, aurora, eclipse } = {}) {
  const share = route.shareAt(u), angle = route.sunAngleAt(u), isEvening = eveningAt(route, u) > 0.5
  const near = [-0.02, -0.01, 0, 0.01, 0.02].map(by => Math.min(1, Math.max(0, u + by)))
  const sun = eclipse?.sunAt(u), dimmed = ({ r, g, b }, at) => { const left = eclipse ? lightLeft(eclipse.sunAt(at).covered) : 1; return { r: r * left, g: g * left, b: b * left } }
  const reading = {
    u,
    at: new Date(route.leaves + share * route.lasts),
    minutes: share * route.lasts / 60_000,
    km: u * route.km,
    place: latLonOf(route.pointAt(u, _place)),
    light: {
      sunHeight: 90 - angle, isEvening,
      ring: route.changes.find(change => Math.abs(change.u - u) < RING)?.type ?? null,
      // A little of the path before and after, for the key
      colours: near.map(at => css(dimmed(inTheLight(lightColour(route.sunAngleAt(at), eveningAt(route, at))), at))),
      inks: near.map(at => css(paperColour(route.sunAngleAt(at)))),
    },
    // The moon is where it is on the sun, in radii of the sun; y is up
    eclipse: sun?.covered >= 0.005 ? { ...sun, kind: eclipse.kind, lasts: eclipse.central ? eclipse.central.minutes[1] - eclipse.central.minutes[0] : 0 } : null,
    moon: null,
    aurora: null,
  }

  const seen = moon?.[Math.round(u * (moon.length - 1))]
  if (seen?.visible && seen.side) {
    reading.moon = { side: seen.side, height: seen.altitudeDeg, viewability: seen.viewability, light: Math.min(1, seen.viewability * seen.brightness * 2) }
  }

  const sample = aurora?.[Math.round(u * (aurora.length - 1))]
  const chance = sample ? Math.max(sample.pole, sample.equator) : 0
  if (chance >= 0.01) {
    // Towards the stronger of the two sides. In the axes of the aurora x goes to 0° longitude and z to the north pole
    const sign = sample.pole >= sample.equator ? 1 : -1, across = sample.starboard * sign
    route.headingAt(u, _heading)
    const ahead = (sample.dir[0] * _heading.x + sample.dir[2] * _heading.y - sample.dir[1] * _heading.z) * sign
    reading.aurora = { chance, side: Math.abs(across) > 0.4 ? (across > 0 ? 'right' : 'left') : ahead > 0 ? 'ahead' : 'behind', isRight: across > 0 }
  }
  return reading
}
