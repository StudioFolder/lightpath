import * as THREE from 'three'
import { latLonToVector3 } from './geoUtils.js'

/**
 * Centripetal Catmull-Rom curve with adjustable tangent strength.
 *
 * Centripetal parameterisation cannot form loops or cusps between control
 * points, however unevenly they are spaced (uniform Catmull-Rom can, which
 * showed up as heading flips on FR24 routes with closely spaced points).
 * `tension` scales the tangents: 1 matches THREE.CatmullRomCurve3's
 * 'centripetal' mode, lower values keep segments straighter between
 * waypoints and concentrate the turning near them.
 *
 * Parameterisation matches CatmullRomCurve3 (t spread uniformly across
 * segments), so getLengths(points.length - 1) still yields per-control-point
 * arc lengths.
 */
export class RouteCurve extends THREE.Curve {
  constructor(points = [], tension = 1) {
    super()
    this.points = points
    this.tension = tension
  }

  getPoint(t, optionalTarget = new THREE.Vector3()) {
    const pts = this.points
    const l = pts.length
    const p = (l - 1) * t
    let i = Math.floor(p)
    let w = p - i
    if (i >= l - 1) {
      i = l - 2
      w = 1
    }

    const p1 = pts[i]
    const p2 = pts[i + 1]
    // Open curve: extrapolate virtual end points, as CatmullRomCurve3 does
    const p0 = i > 0 ? pts[i - 1] : p1.clone().multiplyScalar(2).sub(p2)
    const p3 = i + 2 < l ? pts[i + 2] : p2.clone().multiplyScalar(2).sub(p1)

    let dt0 = Math.sqrt(p0.distanceTo(p1))
    let dt1 = Math.sqrt(p1.distanceTo(p2))
    let dt2 = Math.sqrt(p2.distanceTo(p3))
    if (dt1 < 1e-4) dt1 = 1.0
    if (dt0 < 1e-4) dt0 = dt1
    if (dt2 < 1e-4) dt2 = dt1

    const w2 = w * w
    const w3 = w2 * w
    const h00 = 2 * w3 - 3 * w2 + 1
    const h10 = w3 - 2 * w2 + w
    const h01 = -2 * w3 + 3 * w2
    const h11 = w3 - w2
    const k = dt1 * this.tension

    for (const axis of ['x', 'y', 'z']) {
      const x0 = p0[axis], x1 = p1[axis], x2 = p2[axis], x3 = p3[axis]
      const m1 = ((x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1) * k
      const m2 = ((x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2) * k
      optionalTarget[axis] = h00 * x1 + h10 * m1 + h01 * x2 + h11 * m2
    }

    return optionalTarget
  }
}

/** A curve through these points that never turns back between two of them (Fritsch and Carlson, 1980). xs must rise. */
function createEvenCurve(xs, ys) {
  const last = xs.length - 1
  const steep = (i) => (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i])
  const slopes = xs.map((_, i) => {
    if (i === 0) return steep(0)
    if (i === last) return steep(last - 1)
    const before = steep(i - 1), after = steep(i)
    if (before * after <= 0) return 0
    const w1 = 2 * (xs[i + 1] - xs[i]) + xs[i] - xs[i - 1], w2 = xs[i + 1] - xs[i] + 2 * (xs[i] - xs[i - 1])
    return (w1 + w2) / (w1 / before + w2 / after)
  })
  return (x) => {
    if (x <= xs[0]) return ys[0]
    if (x >= xs[last]) return ys[last]
    let low = 0, high = last
    while (high - low > 1) { const middle = (low + high) >> 1; if (xs[middle] <= x) low = middle; else high = middle }
    const width = xs[high] - xs[low], t = (x - xs[low]) / width, t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * ys[low] + (t3 - 2 * t2 + t) * width * slopes[low] + (3 * t2 - 2 * t3) * ys[high] + (t3 - t2) * width * slopes[high]
  }
}

const TURN_KM = 250      // the camera's course is that of the stretches up to this long on each side of the plane

/**
 * The path a real flight took, for layOut in flightScene.js: where the plane is, which way it
 * flies, which way the camera looks, and how the share of the time and the share of the path go
 * together. Speeds change gradually from one track point to the next, so nothing jerks.
 *
 * @param {Array} controlPoints - Array of { lat, lon, timestamp }, from take-off to landing
 * @param {number} tension      - as given to RouteCurve
 */
export function createFlownPath(controlPoints, tension) {
  const curve = new RouteCurve(controlPoints.map(cp => latLonToVector3(cp.lat, cp.lon, 1)), tension)
  const parts = 8                // lengths measured between two points
  curve.arcLengthDivisions = (controlPoints.length - 1) * parts
  const lengths = curve.getLengths(), length = lengths.at(-1)

  const ms = controlPoints.map(cp => new Date(cp.timestamp).getTime())
  const shares = [], places = []
  controlPoints.forEach((_, i) => {
    const share = (ms[i] - ms[0]) / (ms.at(-1) - ms[0])
    if (shares.length && !(share > shares.at(-1))) return      // two points at the same moment
    shares.push(share)
    places.push(lengths[i * parts] / length)
  })

  // On the ground: between far points the curve itself passes under it
  const ground = curve.getSpacedPoints(500).map(point => point.normalize())
  const km = ground.slice(1).reduce((sum, point, i) => sum + point.angleTo(ground[i]), 0) * 6371, reach = Math.min(TURN_KM / km, 0.3)
  const before = new THREE.Vector3(), after = new THREE.Vector3(), here = new THREE.Vector3()
  const along = (u) => Math.min(1, Math.max(0, u))
  // Before the start and after the end the path goes on in a mirror, or the camera would feel the ends
  const beyond = (u, out) => {
    if (u >= 0 && u <= 1) return curve.getPointAt(u, out)
    const end = u < 0 ? 0 : 1
    curve.getPointAt(2 * end - u, out)
    return out.negate().addScaledVector(curve.getPointAt(end, here), 2)
  }
  const courseOver = (reaches, u, out) => {
    out.set(0, 0, 0)
    for (const reach of reaches) out.add(beyond(u + reach, after)).sub(beyond(u - reach, before))
    curve.getPointAt(along(u), here).normalize()
    return out.addScaledVector(here, -out.dot(here)).normalize()      // along the ground
  }
  const near = [0.0005], wide = [1, 2, 3, 4, 5, 6].map(i => i / 6 * reach)
  return {
    km,
    pointAt: (u, out) => curve.getPointAt(along(u), out).normalize(),
    headingAt: (u, out) => courseOver(near, u, out),
    courseAt: (u, out) => courseOver(wide, u, out),
    placeAt: createEvenCurve(shares, places),
    shareAt: createEvenCurve(places, shares),
  }
}
