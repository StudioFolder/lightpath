import * as THREE from 'three'
import { estimateFlightHours } from './flightTime.js'
import { LONG_HAUL, getFlightScale, latLonToVector3, distanceKm, slopeOf, sizeOnScreen, distanceFor } from './geoUtils.js'
import { getSunAngle, SUNSET_ANGLE } from './solarUtils.js'
import { lightColour, paperColour, skyDarkness } from './lightColours.js'
import { createEclipseLabel, createEndLabels, createTimeLabel } from './sceneUtils.js'
import { createAuroraWings } from './auroraWings.js'
import { createMoonPath } from './moonPath.js'
import { SPOTLIGHT, createSpotlight } from './spotlight.js'

// How a flight looks and moves, for all of them: the opening flights (openingFlight.js) and the ones
// that are searched (searchedFlight.js). Seen from above, the globe is whole and the path tells when
// there was light, the moon and the aurora. Beside the plane, all of that is in the sky.
//
// Everything follows from one number, the seconds since the flight began, so the camera has no
// momentum of its own to stutter or overshoot. The camera itself is not moved: the stage works out
// a pose, and the app applies it for drawing only (cameraView.js).

// ---------- the script, in seconds ----------

export const PACE = 0.9          // of everything below: under 1 it all goes slower
const KM_PER_SECOND = 300        // the same for every long flight, so longer ones take longer
const SLOWER = 0.65              // the shorter ones. 0: all as fast; 1: all as long as one of LONG_HAUL
const SLOW_DOWN = 7              // the last seconds in the air
// How it starts. The camera begins to come down to the plane at the first number of comesDown, and is there
// so many seconds after the take-off. appear: when the plane begins to be kept clear of the panels
const CALM = { isCalm: true, takeOff: 4.4, speedUp: 5, comesDown: [0.4, 4.2], appear: 2 }      // time to look at the whole globe first
const QUICK = { isCalm: false, takeOff: 1, speedUp: 3, comesDown: [0, 5.4], appear: 0.2 }       // the route has been seen before Start
const LONG = 2500                // km; beside the plane everything is closer on shorter flights, down to a share
const CLOSEST = 0.45             // closer than this the coastlines blur

/** Moves of the camera are [starts, ends, value]. */
function writeScript(km, side, isAuroraInView, { isCalm, takeOff, speedUp, comesDown, appear }) {
  const scale = Math.min(1, Math.max(CLOSEST, km / LONG))
  const air = km / (KM_PER_SECOND * Math.min(1, km / LONG_HAUL) ** SLOWER) + (speedUp + SLOW_DOWN) / 2
  const landing = takeOff + air, soon = takeOff + 0.6
  const by = (seconds) => takeOff + Math.min(seconds, 0.5 * air)      // short flights have no time for long moves
  const beside = by(11.6)
  const later = (seconds) => Math.max(beside + 0.3 * air, landing - seconds)
  const swing = Math.min(1, Math.max(0, (air - 7) / 13))
  const pullOut = [landing - Math.min(8, 0.4 * air), landing + 2 * (1 - swing) + 2.5]      // short ones take a little longer for the way out
  const tell = mix(...pullOut, 0.78)                          // by then the times are back
  return {
    scale, isCalm,
    scaleFromAbove: scale * getFlightScale(km).scaleFactor,
    flying: [takeOff, landing, Math.min(speedUp, 0.42 * air), Math.min(SLOW_DOWN, 0.58 * air)],
    appear: [appear, takeOff],
    closeIn: [comesDown[0], by(comesDown[1])],    // down to the plane at the departure
    pullOut,                                      // back out, to see the whole route in its colours
    tell: [tell, tell + 3.5],                     // the moon and the aurora are drawn along the route
    still: pullOut[1] + 3.5,                      // all told: the moment shown when motion is switched off

    // Where the camera stands around the plane: degrees to one side of straight behind it, degrees
    // above it, and distance. Once behind the plane it stays on that side, and only drifts.
    around: [[(50 + 72 * swing) * side], [soon, beside, (isAuroraInView ? 32 : 14) * side], [beside, later(3), (isAuroraInView ? 44 : 26) * side]],
    above: [[42], [soon, by(10.6), 29], [by(10.6), later(5), 31]],
    away: [[0.56 * scale], [soon, by(9.6), 0.64 * scale], [by(9.6), later(5), 0.72 * scale]],
  }
}

export const clamp01 = (x) => Math.min(1, Math.max(0, x))
/** From 0 to 1 with no jolt at either end: speed and acceleration both start and stop at zero. */
export const ease = (x) => { const t = clamp01(x); return t * t * t * (t * (6 * t - 15) + 10) }
export const during = (t, [start, end]) => ease((t - start) / (end - start))
const follow = (t, [[first], ...moves]) => {
  let value = first, before = first
  for (const [start, end, next] of moves) {
    value += (next - before) * during(t, [start, end])
    before = next
  }
  return value
}
export const mix = (a, b, t) => a + (b - a) * t

/** How far along the flight, as a share of its time: speeds up over the first seconds, slows down over the last. */
export const travelled = (t, [start, end, speedUp, slowDown]) => {
  const area = (x) => { const c = clamp01(x); return c ** 6 - 3 * c ** 5 + 2.5 * c ** 4 + Math.max(0, x - 1) }
  const at = (s) => speedUp * area((s - start) / speedUp) - slowDown * area((s - end + slowDown) / slowDown)
  return clamp01(at(Math.min(t, end)) / at(end))
}
/** The other way round: when the flight has come this far. */
export const secondsAt = (share, flying) => {
  let [early, late] = flying
  for (let i = 0; i < 40; i++) {
    const middle = (early + late) / 2
    if (travelled(middle, flying) < share) early = middle
    else late = middle
  }
  return (early + late) / 2
}

/** Up to 1 beside the plane, 0 from above. */
export const closeAt = (seconds, { closeIn, pullOut }) => during(seconds, closeIn) * (1 - during(seconds, pullOut))
/**
 * The size of the plane, the line and the dots. Short routes are seen from so close that what is right
 * beside the plane would be too large from above: there it is as large on screen as on long ones.
 */
const sizeAt = (close, { scale, scaleFromAbove }) => mix(scaleFromAbove, scale, close)
/** Beside the plane, its icon, the line and the dots are this much smaller on screens wider than tall, or they look larger than on a phone. */
const WIDE = 0.9
const slimAt = (close, isWide) => isWide ? mix(1, WIDE, close) : 1
/** How much is seen of the times, the moon and the aurora along the path, which belong to the view from above. */
const fromAbove = (close) => 1 - ease(close * 2.2)

const inHours = (ms) => { const minutes = Math.round(ms / 60_000); return `${Math.floor(minutes / 60)}h ${minutes % 60}m` }

// ---------- a route and its light ----------

export const RADIUS = 2.01
const _place = new THREE.Vector3()
export const latLonOf = ({ x, y, z }) => ({ lat: Math.asin(Math.min(1, Math.max(-1, y))) * 180 / Math.PI, lon: Math.atan2(z, -x) * 180 / Math.PI - 180 })

/** The shortest line between two places. */
function shortestPath(from, to) {
  const start = latLonToVector3(from.lat, from.lon, 1), end = latLonToVector3(to.lat, to.lon, 1)
  const angle = start.angleTo(end)
  const headingAt = (u, out) => out.copy(start).multiplyScalar(-Math.cos((1 - u) * angle)).addScaledVector(end, Math.cos(u * angle)).normalize()
  const pointAt = (u, out) => out.copy(start).multiplyScalar(Math.sin((1 - u) * angle)).addScaledVector(end, Math.sin(u * angle)).normalize()
  return {
    km: distanceKm(from, to), pointAt,
    headingAt, guideAt: (u, place, course) => { pointAt(u, place); headingAt(u, course) },
    placeAt: (share) => share, shareAt: (u) => u,
  }
}

/**
 * The middle of a path, seen with this side up: as far from its farthest places on the left as on the
 * right, and from the highest as from the lowest.
 *
 * @param {THREE.Vector3[]} places - along the path
 * @param {THREE.Vector3} centre - near the middle. It is moved there
 * @param {(centre: THREE.Vector3) => THREE.Vector3} upAt - at a right angle to the centre
 */
export function moveToMiddle(places, centre, upAt) {
  const middleOf = (angles) => (Math.min(...angles) + Math.max(...angles)) / 2
  const right = new THREE.Vector3()
  for (let i = 0; i < 6; i++) {
    const up = upAt(centre)
    right.crossVectors(up, centre)
    const aside = middleOf(places.map(place => Math.atan2(place.dot(right), place.dot(centre))))
    const higher = middleOf(places.map(place => Math.asin(Math.min(1, Math.max(-1, place.dot(up))))))
    centre.multiplyScalar(Math.cos(aside)).addScaledVector(right, Math.sin(aside))
    centre.multiplyScalar(Math.cos(higher)).addScaledVector(up, Math.sin(higher)).normalize()
  }
}

/**
 * How to look at a whole route from above (see viewOfRoute): at the middle of the path itself, which can be
 * far from the shortest line between its ends (over the pole, instead of over Siberia), and with both ends
 * level. Up is north, or where it can't be, on routes between north and south or over a pole, the side that
 * has the departure on the left.
 *
 * @param {(u: number, out: THREE.Vector3) => THREE.Vector3} pointAt
 * @returns {{ centre: THREE.Vector3, level: THREE.Vector3 }} the place to look at, and up
 */
function frame(pointAt) {
  const places = Array.from({ length: 33 }, (_, i) => pointAt(i / 32, new THREE.Vector3()))
  const across = places.at(-1).clone().sub(places[0]), level = new THREE.Vector3()
  const centre = places.reduce((sum, place) => sum.add(place), new THREE.Vector3()).normalize()
  const levelAt = (centre) => level.crossVectors(centre, across).normalize()
  if (across.length() < 1e-6) return { centre, level: level.set(0, 1, 0) }
  moveToMiddle(places, centre, levelAt)
  if (levelAt(centre).y < -0.34) level.negate()
  return { centre, level }
}

/**
 * @param {object} flight
 * @param {{ lat: number, lon: number, code: string }} flight.from
 * @param {{ lat: number, lon: number, code: string }} flight.to
 * @param {string | number | Date} flight.departure
 * @param {number} [flight.lasts] - in ms, an estimate if left out
 * @param {object} [flight.path] - the path that was flown, see createFlownPath; the shortest line if left out
 * @param {boolean} [flight.isCalm] - shows the whole globe for a while before the take-off
 */
export function layOut({ from, to, departure, lasts = estimateFlightHours(from, to, departure) * 3_600_000, path, isCalm = false }) {
  const isFlown = !!path
  const { km, pointAt, headingAt, guideAt, placeAt, shareAt } = path ?? shortestPath(from, to)
  const leaves = new Date(departure).getTime()
  // u is always the share of the path; the share of the time is another number when the speed changes
  const sunAngleAt = (u) => {
    const { lat, lon } = latLonOf(pointAt(u, _place))
    return getSunAngle(lat, lon, new Date(leaves + shareAt(u) * lasts))
  }

  const { centre, level } = frame(pointAt)

  // Sunsets and sunrises, looked for in hundredths of the way and then found to the second. Each time
  // goes above the line, or below it if it would cover the time before it. The daylight is counted
  // from one to the next, in whole minutes, so that it always agrees with the times along the path
  const changes = [], point = new THREE.Vector3(), heading = new THREE.Vector3()
  const isDayAt = (u) => sunAngleAt(u) < SUNSET_ANGLE, minuteAt = (u) => Math.round(shareAt(u) * lasts / 60_000)
  let wasDay = isDayAt(0.005), daylight = 0, since = 0
  let darkest = 0.5, darkestSun = 0
  for (let i = 1; i < 100; i++) {
    const u = (i + 0.5) / 100, sun = sunAngleAt(u), isDay = sun < SUNSET_ANGLE
    if (isDay !== wasDay) {
      let before = u - 0.01, at = u
      for (let k = 0; k < 14; k++) {
        const middle = (before + at) / 2
        if (isDayAt(middle) === isDay) at = middle
        else before = middle
      }
      const aside = new THREE.Vector3().crossVectors(pointAt(at, point), headingAt(at, heading))
      const last = changes.at(-1), isCrowded = last && at - last.u < 0.05
      aside.multiplyScalar(isCrowded ? -Math.sign(aside.dot(last.aside)) || 1 : Math.sign(aside.dot(level)) || 1)
      changes.push({ u: at, type: isDay ? 'sunrise' : 'sunset', time: inHours(shareAt(at) * lasts), aside })
      if (wasDay) daylight += minuteAt(at) - since
      since = minuteAt(at)
    }
    if (sun > darkestSun) { darkestSun = sun; darkest = u }
    wasDay = isDay
  }
  if (wasDay) daylight += Math.round(lasts / 60_000) - since

  // The camera looks north: from the right of the plane, or its left. The aurora is towards the
  // nearer pole, so north of northern flights. On southern ones the camera stays closer to straight
  // behind, to have it in view as well
  guideAt(0.5, point, heading)
  const side = point.cross(heading).y >= 0 ? 1 : -1
  const isAuroraInView = pointAt(darkest, new THREE.Vector3()).y > 0

  return { from, to, km, leaves, lasts, isFlown, pointAt, headingAt, guideAt, placeAt, shareAt, sunAngleAt, changes, daylight, side, centre, level, script: writeScript(km, side, isAuroraInView, isCalm ? CALM : QUICK) }
}

/** Places along a route, for the moon and the daylight: when the plane is there, and how long it takes to fly past each. */
export function placesAlong({ pointAt, shareAt, leaves, lasts }, count) {
  const point = new THREE.Vector3()
  return Array.from({ length: count }, (_, i) => {
    const u = (i + 0.5) / count
    return { ...latLonOf(pointAt(u, point)), time: new Date(leaves + shareAt(u) * lasts), durationMs: (shareAt((i + 1) / count) - shareAt(i / count)) * lasts }
  })
}

/**
 * The same route for auroraAlong.js, both ends included.
 * @returns {{ points: number[][], times: number[] }} unit vectors (x to 0° longitude, z to the north pole) and ms
 */
export function pathOf({ pointAt, shareAt, leaves, lasts }, count) {
  const shares = Array.from({ length: count }, (_, i) => i / (count - 1)), point = new THREE.Vector3()
  return {
    points: shares.map(u => { const { x, y, z } = pointAt(u, point); return [x, -z, y] }),
    times: shares.map(u => leaves + shareAt(u) * lasts),
  }
}

// ---------- the line ----------

// One ribbon that always faces the camera: flown, it has the colours of the light and a soft glow, the
// same all along; still to fly, it is the same thin line as every other route. Behind the plane it is a
// little lighter, but only in flight: afterwards every colour has to mean the light that was there.
const TRAIL = 0.45              // how much lighter: 0 not at all, 1 as the place that is pointed at
const LINE_VERTEX = `
  uniform float uPixel; uniform float uSize;
  attribute vec3 heading; attribute float side; attribute float along; attribute vec3 light; attribute vec3 paper;
  varying float vAcross; varying float vAlong; varying float vFar; varying float vSeen; varying float vDay; varying vec3 vLight; varying vec3 vPaper;
  #ifdef ECLIPSE
  attribute float covered; varying float vCovered;
  #endif
  void main() {
    #ifdef ECLIPSE
    vCovered = covered;
    #endif
    vec3 toEye = cameraPosition - position;
    vFar = uPixel * length(toEye);                  // the size of one pixel there
    float reach = max(0.026 * uSize, 11.0 * vFar);
    vAcross = side * reach;
    vAlong = along; vLight = light; vPaper = paper;
    vDay = smoothstep(0.25, 0.8, light.g);
    vSeen = smoothstep(0.02, 0.2, dot(normalize(toEye), normalize(position)));    // sinks behind the horizon
    vec3 p = position + normalize(cross(heading, toEye)) * vAcross;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`
const LINE_FRAGMENT = `${SPOTLIGHT}
  uniform float uSize; uniform float uHead; uniform float uTrail; uniform float uDrawn; uniform float uShown; uniform float uPaper;
  varying float vAcross; varying float vAlong; varying float vFar; varying float vSeen; varying float vDay; varying vec3 vLight; varying vec3 vPaper;
  #ifdef ECLIPSE
  uniform vec2 uTotal; varying float vCovered;
  #endif
  float line(float half_) { return 1.0 - smoothstep(half_ - 0.6 * vFar, half_ + 0.6 * vFar, abs(vAcross)); }
  void main() {
    float reach = max(0.026 * uSize, 11.0 * vFar);
    float flown = smoothstep(0.0, 0.0035, uHead - vAlong);       // comes out from under the plane
    vec3 thinColour = vec3(uPaper > 0.5 ? 0.1 : 1.0);
    float thin = line(0.55 * vFar) * 0.5 * step(vAlong, uDrawn) * (1.0 - flown);
    // In an eclipse the line has the light that is left, as the eye sees it: see lightLeft in eclipseAlong.js.
    // Totality is black with a pale edge and a glow, like the sun then. On paper, where grey would be lost on
    // the grey of the globe, the white line has a black core instead, which widens as the sun is covered
    float usual = max(0.0024 * uSize, 1.5 * vFar), wide = usual, left = 1.0, total = 0.0, black = 0.0, corona = 0.0;
    #ifdef ECLIPSE
    float soft = fwidth(vAlong), within = (vAlong - uTotal.x) / (uTotal.y - uTotal.x);
    left = pow(max(0.0, 1.0 - vCovered), 0.3333);
    total = smoothstep(-soft, soft, vAlong - uTotal.x) * smoothstep(-soft, soft, uTotal.y - vAlong);
    corona = total * smoothstep(0.0, 0.5, within) * smoothstep(0.0, 0.5, 1.0 - within);
    black = mix(uPaper * smoothstep(0.02, 0.2, vCovered) * line(mix(0.2 * vFar, 0.58 * usual, vCovered)), line(usual + 0.2 * vFar), total);
    wide += mix(0.8 * vCovered * uPaper, 1.1, total) * vFar;
    #endif
    float thick = line(wide) * flown;
    float near = spotlight(vAlong) * uLit, dim = dimmed(vAlong), behind = max(uTrail * exp(-(uHead - vAlong) * 16.0) * dim, near) * left;
    vec3 light = uPaper > 0.5 ? vPaper : vLight * left;
    float fall = max(0.0, 1.0 - abs(vAcross) / reach);
    vec3 hue = vLight / max(0.2, max(vLight.r, max(vLight.g, vLight.b)));
    float start = smoothstep(0.0, 0.03, uHead - vAlong);
    vec3 glow = fall * fall * fall * (hue * (0.2 + 0.5 * behind) * mix(1.0, 0.5, vDay) * left * start + vec3(0.95, 1.0, 1.1) * corona) * flown * (1.0 - uPaper);
    vec3 core = mix(light, mix(hue, vec3(1.0), 0.25), 0.7 * behind * (1.0 - uPaper));      // the night is dark blue: lighter near the plane, to be seen
    core = mix(mix(core, vec3(0.97), total), vec3(0.02), black);
    // On paper the line fades away from there, as black can't get darker. On the globe it gets darker, and fades a little
    float ink = mix(mix(0.7, 1.0, dim), dim, uPaper), darker = mix(dim, 1.0, uPaper);
    thick *= ink;
    float a = max(thin, thick);
    vec3 colour = thinColour * thin * (1.0 - thick) + core * thick * darker + glow * (1.0 - thick) * (dim + 0.6 * near);
    // A grain finer than the screen's steps of colour, so that the long way from violet to the dark of the night has no bands
    colour += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 * min(1.0, 8.0 * (thick + fall * fall * fall)) * (1.0 - uPaper);
    gl_FragColor = vec4(colour, a) * uShown * vSeen;
  }
`

function createLine(spot, { pointAt, headingAt, sunAngleAt, shareAt, lasts, script }, eclipse) {
  const count = 700
  const position = [], heading = [], side = [], along = [], light = [], paper = [], covered = [], index = []
  const p = new THREE.Vector3(), h = new THREE.Vector3()
  const angles = Array.from({ length: count + 1 }, (_, i) => sunAngleAt(i / count))

  // Evening or morning: how fast the sun goes down, in degrees an hour, over a stretch long enough
  // to even out the turns of a path that was flown. Where it hardly moves the colours are between
  // those of the two, so the path has no jump from one to the other
  const STRETCH = 10
  const eveningAt = (i) => {
    const from = Math.max(0, i - STRETCH), to = Math.min(count, i + STRETCH)
    const hours = (shareAt(to / count) - shareAt(from / count)) * lasts / 3_600_000
    return ease(0.5 + 0.5 * (angles[to] - angles[from]) / Math.max(hours, 1e-6))
  }

  for (let i = 0; i <= count; i++) {
    const u = i / count
    pointAt(u, p).multiplyScalar(RADIUS)
    headingAt(u, h)
    const angle = angles[i]
    const c = lightColour(angle, eveningAt(i)), bw = paperColour(angle)
    for (const s of [-1, 1]) {
      position.push(p.x, p.y, p.z); heading.push(h.x, h.y, h.z); side.push(s); along.push(u)
      light.push(c.r, c.g, c.b); paper.push(bw.r, bw.g, bw.b)
    }
    if (eclipse) { const share = eclipse.sunAt(u).covered; covered.push(share, share) }
    if (i < count) { const k = i * 2; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) }
  }
  const geometry = new THREE.BufferGeometry()
  const set = (name, values, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size))
  set('position', position, 3); set('heading', heading, 3); set('side', side, 1)
  set('along', along, 1); set('light', light, 3); set('paper', paper, 3)
  if (eclipse) set('covered', covered, 1)
  geometry.setIndex(index)

  const material = new THREE.ShaderMaterial({
    uniforms: { uPixel: { value: 0.001 }, uSize: { value: script.scale }, uHead: { value: 0 }, uTrail: { value: 0 }, uDrawn: { value: 0 }, uShown: { value: 1 }, uPaper: { value: 0 }, uTotal: { value: new THREE.Vector2(...(eclipse?.kind === 'total' ? eclipse.central.u : [2, 3])) }, ...spot },
    defines: eclipse ? { ECLIPSE: '' } : {},
    vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}

// ---------- one flight in the scene ----------

const NEVER = Promise.resolve(null)
const RING = 2.8                // pixels from the middle of a ring to its edge
const DIMMED = 0.5              // what is left of the sunsets and sunrises while another place is pointed at
const inkOf = (isPaper) => isPaper ? 0x1a1a1a : 0xffffff

/**
 * Its line, the two airports, and what is told along the path.
 *
 * @param {object} route - from layOut
 * @param {object} options
 * @param {boolean} options.isPaper
 * @param {number} options.scale - of the moon's line and the aurora's strokes
 * @param {Array} [options.moon] - perPoint of computeMoonSummary
 * @param {object | null} [options.eclipse] - from seeEclipseAlong
 * @param {(thing: THREE.Texture | THREE.Object3D) => void} [options.warmUp] - sends a texture, or what draws an object, to the graphics card before it is needed
 * @param {object} [options.after] - the flight whose place it takes: with the same airports, the labels stay
 */
export function createFlight(route, { isPaper, scale, moon = [], eclipse = null, warmUp = () => {}, after }) {
  const group = new THREE.Group()
  const spot = createSpotlight(), line = createLine(spot, route, eclipse)
  group.add(line)
  const placeOf = (u) => route.pointAt(u, new THREE.Vector3()).multiplyScalar(RADIUS)

  const dots = [0, 1].map(u => {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 16), new THREE.MeshBasicMaterial({ transparent: true }))
    dot.position.copy(placeOf(u))
    group.add(dot)
    return dot
  })

  let labels = [], times = [], request = 0, isDisposed = false, haveLabelsStayed = false
  const ends = [placeOf(0).sub(placeOf(0.05)), placeOf(1).sub(placeOf(0.95))]      // the way the line leaves, without the first turns of a real flight
  const labelling = (after?.giveLabels(route) ?? NEVER).then(given => {
    haveLabelsStayed = given !== null
    return given ?? createEndLabels(dots.map(dot => dot.position), ends, route.from.code, route.to.code)
  })
  labelling.then(made => {
    labels = made
    if (isDisposed) return
    for (const label of labels) {
      if (!haveLabelsStayed) label.visible = false
      group.add(label)
      warmUp(label.material.uniforms.uInk.value)
      warmUp(label)
    }
  })

  // The times of sunsets and sunrises, with a hoop over the line: only its upper half, as the line would hide the rest
  const _matrix = new THREE.Matrix4(), _across = new THREE.Vector3(), _above = new THREE.Vector3(), _along = new THREE.Vector3()
  const putRing = (ring, u) => {
    route.pointAt(u, ring.position).multiplyScalar(RADIUS)
    _above.copy(ring.position).normalize()
    route.headingAt(u, _along)
    ring.quaternion.setFromRotationMatrix(_matrix.makeBasis(_across.crossVectors(_above, _along), _above, _along))
  }
  const createRing = (u) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.25, 8, 24, Math.PI), new THREE.MeshBasicMaterial({ color: inkOf(isPaper), transparent: true, depthTest: false }))
    putRing(ring, u)
    ring.renderOrder = 1
    group.add(ring)
    return ring
  }
  const rings = route.changes.map(({ u }) => createRing(u))

  // Where totality starts and ends, or the ring of an annular eclipse, there is a hoop too. What is said of
  // it goes beside the middle, above the line unless a sunset or a sunrise is there
  const eclipseRings = (eclipse?.central?.u ?? []).map(createRing)
  const eclipseNote = eclipse && { u: eclipse.most.u, from: eclipse.central?.u[1] ?? eclipse.most.u, position: placeOf(eclipse.most.u), aside: route.headingAt(eclipse.most.u, new THREE.Vector3()).cross(route.pointAt(eclipse.most.u, _above)), label: null }
  if (eclipseNote) {
    const near = route.changes.find(({ u }) => Math.abs(u - eclipseNote.u) < 0.12)
    eclipseNote.aside.multiplyScalar(near ? -Math.sign(eclipseNote.aside.dot(near.aside)) || 1 : Math.sign(eclipseNote.aside.dot(route.level)) || 1)
  }
  const removeEclipseLabel = () => { eclipseNote.label?.removeFromParent(); eclipseNote.label?.material.map.dispose(); eclipseNote.label?.material.dispose() }
  const makeEclipseLabel = () => {
    removeEclipseLabel()
    const { kind, central, most } = eclipse
    eclipseNote.label = createEclipseLabel(...(central
      ? [`${kind === 'total' ? 'Totality' : 'Ring of the sun'}, ${Math.max(1, Math.round(central.minutes[1] - central.minutes[0]))} min`, central.minutes.map(minutes => inHours(minutes * 60_000)).join(' to ')]
      : [`Sun ${Math.round(most.covered * 100)}% covered`, `at ${inHours(most.minutes * 60_000)}`]), isPaper)
    eclipseNote.label.position.copy(eclipseNote.position)
    group.add(eclipseNote.label)
    warmUp(eclipseNote.label.material.map)
  }
  let pointed = null      // one more, at the place of the path that is pointed at
  const pointAt = (u) => {
    putRing(pointed, u)
    // On paper the line goes from white to black, and the ring is the other of the two
    pointed.material.color.setHex(inkOf(isPaper && paperColour(route.sunAngleAt(u)).r > 0.45))
  }
  const removeTimes = () => times.forEach(sprite => { sprite.removeFromParent(); sprite.material.map.dispose(); sprite.material.dispose() })
  const makeTimes = async () => {
    const current = ++request
    const made = await Promise.all(route.changes.map(({ time, type }) => createTimeLabel(time, type, isPaper)))
    if (current !== request) return
    removeTimes()
    times = made
    times.forEach((sprite, i) => {
      Object.assign(sprite.material, { depthTest: false, opacity: 0 })
      sprite.renderOrder = 4
      sprite.position.copy(rings[i].position)
      group.add(sprite)
      warmUp(sprite.material.map)
    })
  }

  const moonPath = createMoonPath({ perPoint: moon, pointAt: placeOf, headingAt: u => route.headingAt(u, new THREE.Vector3()), scale, isReal: route.isFlown, spot })
  moonPath.show(0, isPaper)
  group.add(moonPath.group)
  warmUp(moonPath.group)

  let wings = null, wingsAge = 0
  const _toEye = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3()

  const flight = {
    group, route,

    /**
     * Lights up one place of the path, with a ring over it, and darkens the rest, the sunsets and sunrises too.
     * @param {number} u - the place, as a share of the path
     * @param {number} lit - 0 to 1
     * @param {number} spread - how far the light goes, as a share of the path
     */
    light(u, lit, spread) {
      spot.uFocus.value = u
      spot.uLit.value = lit
      spot.uSpread.value = spread
      if (lit === 0) return
      if (!pointed) {
        pointed = createRing(u)
        pointed.visible = false
        pointed.renderOrder = 1.5
      }
      pointAt(u)
    },

    /** Whoever has the same airports can go on with these labels, so that they don't blink. */
    giveLabels({ from, to }) {
      if (from.code !== route.from.code || to.code !== route.to.code) return null
      return labelling.then(made => { labels = []; return made })
    },

    /** @param {Array | null} samples - what can be seen of the aurora, see auroraAlong.js */
    setAurora(samples) {
      wings?.dispose()
      if (!wings) wingsAge = 0
      wings = samples && !isDisposed ? createAuroraWings({ samples, km: route.km, scale, spot }) : null
      if (!wings) return
      wings.setPaper(isPaper)
      wings.mesh.visible = false
      wings.mesh.renderOrder = -0.5      // over the oval, under the path
      group.add(wings.mesh)
      warmUp(wings.mesh)
    },

    setPaper(paper) {
      isPaper = paper
      line.material.uniforms.uPaper.value = paper ? 1 : 0
      for (const { material } of dots) material.color.setHex(paper ? 0x1a1a1a : 0xe0e0e0)
      for (const { material } of [...rings, ...eclipseRings]) material.color.setHex(inkOf(paper))
      if (pointed) pointAt(spot.uFocus.value)
      makeTimes()
      if (eclipse) makeEclipseLabel()
      wings?.setPaper(paper)
    },

    /**
     * @param {object} now
     * @param {number} now.u - how far along the path the plane is
     * @param {number} [now.head] - how far the coloured line goes, up to the plane's tail
     * @param {number} [now.drawn] - how much there is of the thin line
     * @param {number[]} [now.arrived] - how much there is of each airport
     * @param {number} now.told - how much of the moon and the aurora along the path
     * @param {number} [now.shown] - of all of it
     * @param {number} [now.entering] - the same while it takes the place of another flight; labels that have stayed are there already
     * @param {number} [now.close] - 1 beside the plane, 0 from above
     * @param {boolean} [now.isWide] - the screen is wider than tall
     * @param {number} now.pixel - the size of one, at distance 1
     * @param {THREE.Camera | { position: THREE.Vector3, quaternion: THREE.Quaternion }} now.eye
     * @param {{ moon: number, aurora: number }} now.layers - 0 when switched off, 1 when on
     * @param {number} [now.ms] - since the last time
     */
    show({ u, head = u, drawn = 1, arrived = [1, 1], told, shown: all = 1, entering = 1, close = 0, isWide = false, pixel, eye, layers, ms = 0 }) {
      const { uniforms } = line.material, shown = all * entering, scaleNow = sizeAt(close, route.script) * slimAt(close, isWide)
      uniforms.uPixel.value = pixel
      uniforms.uSize.value = scaleNow
      uniforms.uHead.value = head
      uniforms.uTrail.value = TRAIL * (1 - told)
      uniforms.uDrawn.value = drawn
      uniforms.uShown.value = shown

      const above = fromAbove(close) * shown
      const setOpacity = (object, opacity) => { object.material.opacity = opacity; object.visible = opacity > 0 }
      const inSight = ({ position }) => ease(_toEye.copy(eye.position).sub(position).normalize().dot(position) / RADIUS / 0.12)      // goes with its place behind the globe

      dots.forEach((dot, i) => {
        dot.scale.setScalar(Math.max(0.004 * scaleNow, 3.2 * pixel * eye.position.distanceTo(dot.position)))
        setOpacity(dot, shown * arrived[i])
      })
      labels.forEach((label, i) => {
        setOpacity(label, (haveLabelsStayed ? all : shown) * arrived[i])
        label.material.uniforms.uAway.value.lerp(ends[i], ms ? 1 - Math.exp(-ms / 150) : 1).normalize()
      })
      _right.set(1, 0, 0).applyQuaternion(eye.quaternion)
      _up.set(0, 1, 0).applyQuaternion(eye.quaternion)
      const sizeOf = ({ position }) => pixel * eye.position.distanceTo(position), lit = spot.uLit.value
      if (pointed) {
        pointed.scale.setScalar(RING * sizeOf(pointed))
        setOpacity(pointed, above * lit * inSight(pointed))
      }
      const standsOut = (at) => { const away = (at - spot.uFocus.value) / (spot.uSpread.value * 0.25); return mix(1, mix(DIMMED, 1, Math.exp(-away * away)), lit) }      // lights up again as the pointer gets there, from about 20 pixels
      // Beside the line, on its side
      const putBeside = (sprite, aside, [width, height], gap, size) => {
        const x = aside.dot(_right), y = aside.dot(_up), length = Math.hypot(x, y) || 1
        sprite.center.set(0.5 - gap[0] * x / length, 0.5 - gap[1] * y / length)
        sprite.scale.set(width * size, height * size, 1)
      }
      eclipseRings.forEach((ring, i) => {
        const at = eclipse.central.u[i]
        ring.scale.setScalar(1.5 * RING * sizeOf(ring))      // wider, as the line is there
        setOpacity(ring, above * clamp01((u - at) / Math.min(0.01, 1 - at)) * inSight(ring) * standsOut(eclipse.most.u))
      })
      if (eclipseNote) {
        putBeside(eclipseNote.label, eclipseNote.aside, [130, 34], [0.53, 0.72], sizeOf(eclipseNote))
        setOpacity(eclipseNote.label, above * clamp01((u - eclipseNote.from) / Math.min(0.02, 1 - eclipseNote.from)) * inSight(eclipseNote) * standsOut(eclipseNote.u))
      }
      route.changes.forEach(({ u: at, aside }, i) => {
        const opacity = above * clamp01((u - at) / Math.min(0.02, 1 - at)) * inSight(rings[i]) * standsOut(at)
        const size = sizeOf(rings[i])
        rings[i].scale.setScalar(RING * size)
        setOpacity(rings[i], opacity)
        if (!times[i]) return
        putBeside(times[i], aside, [57, 19], [0.525, 0.65], size)
        setOpacity(times[i], opacity)
      })

      moonPath.show(told, isPaper, above * layers.moon)
      if (wings) {
        wingsAge += ms
        const opacity = above * layers.aurora * (ms ? ease(wingsAge / 500) : 1)
        wings.setProgress(told)
        wings.setOpacity(opacity)
        wings.mesh.visible = told > 0 && opacity > 0
      }
    },

    dispose() {
      isDisposed = true
      request++
      group.removeFromParent()
      removeTimes()
      if (eclipseNote) removeEclipseLabel()
      labelling.then(() => labels.forEach(label => label.material.dispose()))
      moonPath.dispose()
      wings?.dispose()
      for (const mesh of [line, ...dots, ...rings, ...eclipseRings, ...(pointed ? [pointed] : [])]) { mesh.geometry.dispose(); mesh.material.dispose() }
    },
  }
  flight.setPaper(isPaper)
  return flight
}

// ---------- the plane and the camera ----------

const FOV = 52, NARROW_FOV = 62      // beside the plane, on computers and on phones held upright

/**
 * @param {object} options
 * @param {THREE.Texture} options.planeTexture
 * @param {THREE.Texture} options.planePaperTexture
 * @param {THREE.Texture} options.glowTexture - for the lights on the wings
 */
export function createStage({ planeTexture, planePaperTexture, glowTexture }) {
  const group = new THREE.Group()

  const planeGeometry = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).rotateY(Math.PI)
  const plane = new THREE.Mesh(planeGeometry, new THREE.MeshBasicMaterial({ map: planeTexture, transparent: true, side: THREE.DoubleSide, depthWrite: false }))
  plane.renderOrder = 2
  group.add(plane)

  const lights = [-1, 1].map(() => {
    const light = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }))
    light.renderOrder = 3
    group.add(light)
    return light
  })

  let isPaper = false
  const pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: 50, centreY: 0.5 }
  const p = new THREE.Vector3(), n = new THREE.Vector3(), h = new THREE.Vector3(), r = new THREE.Vector3(), up = new THREE.Vector3()
  const guide = new THREE.Vector3(), zenith = new THREE.Vector3(), course = new THREE.Vector3(), abeam = new THREE.Vector3()
  const eye = new THREE.Vector3(), farEye = new THREE.Vector3(), target = new THREE.Vector3(), back = new THREE.Vector3(), seen = new THREE.Vector3()
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), whole = new THREE.Quaternion()
  const centre = new THREE.Vector3(), upwards = new THREE.Vector3(0, 1, 0)
  const turned = new THREE.Quaternion(), axis = new THREE.Vector3()
  const ways = { above: new THREE.Quaternion(), under: new THREE.Quaternion() }      // how the pose was turned from each view, see goBack

  /**
   * Takes the pose back to another view: by an even turn, and by equal steps in how large the globe is
   * in the picture. The plane glides between its places in the two pictures, and the rest turns around it.
   * @param {number} share - how much is left of this pose
   * @param {{ position: THREE.Vector3, quaternion: THREE.Quaternion, fov: number, centreY?: number }} view
   * @param {THREE.Quaternion} way - the turn between the two, as of the last time. All 0 when it can be any
   */
  const goBack = (share, { position, quaternion, fov, centreY = 0.5 }, way) => {
    const midway = mix(fov, pose.fov, share)
    const size = Math.exp(mix(Math.log(sizeOnScreen(position.length(), fov)), Math.log(sizeOnScreen(pose.position.length(), pose.fov)), share))
    farEye.copy(position).normalize()
    const near = seen.copy(p).sub(pose.position).applyQuaternion(turn.copy(pose.quaternion).invert()).normalize()
    const far = target.copy(p).sub(position).applyQuaternion(turn.copy(quaternion).invert()).normalize()
    const wanted = far.lerp(near, share).normalize()

    whole.setFromUnitVectors(farEye, eye.copy(pose.position).normalize())
    pose.position.copy(farEye).applyQuaternion(turn.identity().slerp(whole, share)).multiplyScalar(distanceFor(size, midway))
    // The shorter way round can become the longer one while the camera is between the two: it goes on the way it began, or it would jump
    turned.copy(quaternion).invert().multiply(pose.quaternion)
    if ((way.dot(turned) || turned.w) < 0) turned.set(-turned.x, -turned.y, -turned.z, -turned.w)
    way.copy(turned)
    const sine = axis.copy(turned).length()
    pose.quaternion.copy(quaternion).multiply(turn.setFromAxisAngle(axis.divideScalar(sine || 1), 2 * Math.atan2(sine, turned.w) * share))
    whole.setFromUnitVectors(wanted.applyQuaternion(pose.quaternion), back.copy(p).sub(pose.position).normalize())
    pose.quaternion.premultiply(whole)
    pose.fov = midway
    pose.centreY = mix(centreY, pose.centreY, share)
  }

  return {
    group,
    pose,
    /** 0 to 1: how dark the sky is where the plane is. */
    night: 0,

    /** Takes the plane away, while there is no flight. */
    hide() {
      for (const object of [plane, ...lights]) object.visible = false
    },

    /**
     * Shows one moment of a flight, and works out where it is seen from.
     *
     * @param {object} flight - from createFlight
     * @param {number} seconds - since it began
     * @param {object} now - goes on to flight.show(), with:
     * @param {number} [now.follow] - 1 to go down to the plane when it is time, 0 to stay above, or on the way between the two
     * @param {{ position: THREE.Vector3, quaternion: THREE.Quaternion, fov: number, centreY?: number }} now.above - how the whole globe is seen: the camera looks at its centre
     * @param {object} [now.under] - another view to come from or go to, see goBack
     * @param {number} [now.strength] - how much is seen of this flight, and how much of the view under it
     * @param {{ width: number, height: number, top: number, bottom: number, rest: number }} now.screen - in pixels; top and bottom are
     *   where the panels leave room, and rest is where the plane sits between the two, from 0 to 1
     * @param {boolean} [now.hasPlane]
     * @param {number} [now.path] - how far the coloured line goes at least; the plane decides otherwise
     */
    show(flight, seconds, { follow: following = 1, above, under, strength = 1, screen: { width, height, top, bottom, rest }, hasPlane = true, path = 0, shown: all = 1, ...now }) {
      const { route } = flight, { script } = route, shown = all * strength
      const u = route.placeAt(travelled(seconds, script.flying))
      const closeness = closeAt(seconds, script) * following
      const isNarrow = width < height
      const isEven = !script.isCalm || isNarrow        // whether the way down and back is an even turn, see goBack; from afar, with a whole globe, it is a wider one
      const close = isEven ? 1 : closeness             // how close this pose is
      const freeTop = Math.min(top / height, 0.6), freeBottom = Math.max(bottom / height, freeTop + 0.1)

      const scaleNow = sizeAt(closeness, script)
      route.pointAt(u, n); route.headingAt(u, h); r.crossVectors(h, n)
      p.copy(n).multiplyScalar(RADIUS + 0.012 * scaleNow)

      // Around the plane, or where it would be on the camera's own path: the camera doesn't take every
      // turn of a real flight, and the plane moves a little in the picture instead
      route.guideAt(u, zenith, course); abeam.crossVectors(course, zenith)
      guide.copy(zenith).multiplyScalar(RADIUS + 0.012 * script.scale)
      const aside = follow(seconds, script.around) * Math.PI / 180, high = follow(seconds, script.above) * Math.PI / 180
      const distance = follow(seconds, script.away) * (isNarrow ? 1.2 : 1)
      eye.copy(guide)
        .addScaledVector(course, -distance * Math.cos(high) * Math.cos(aside))
        .addScaledVector(abeam, distance * Math.cos(high) * Math.sin(aside))
        .addScaledVector(zenith, distance * Math.sin(high))

      // Between above and beside: the direction turns, the height above the ground shrinks by equal shares
      farEye.set(0, 0, 1).applyQuaternion(above.quaternion)
      const altitude = Math.exp(mix(Math.log(above.position.length() - 2), Math.log(eye.length() - 2), close))
      eye.normalize()
      whole.setFromUnitVectors(farEye, eye)
      turn.identity().slerp(whole, close)
      pose.position.copy(farEye).applyQuaternion(turn).multiplyScalar(2 + altitude)
      target.copy(guide).addScaledVector(course, 0.10 * script.scale).multiplyScalar(close)
      up.copy(upwards).applyQuaternion(above.quaternion).multiplyScalar(1 - close).addScaledVector(zenith, close).normalize()
      back.copy(pose.position).sub(target).normalize()
      pose.quaternion.setFromRotationMatrix(matrix.lookAt(back, centre, up))
      pose.fov = mix(above.fov, isNarrow ? NARROW_FOV : FOV, close)
      pose.centreY = mix(above.centreY ?? 0.5, mix(freeTop, freeBottom, rest), close)

      // The plane would pass behind a panel on the way in and out: move everything, gently
      const isFlying = during(seconds, script.appear) * (1 - during(seconds, [script.flying[1] - 2, script.flying[1] + 1]))
      seen.copy(p).sub(pose.position).applyQuaternion(turn.copy(pose.quaternion).invert())
      const planeY = pose.centreY * height + seen.y / seen.z * height / 2 / slopeOf(pose.fov)
      const softly = (overlap) => (overlap + Math.hypot(overlap, 40)) / 2 / height
      pose.centreY += isFlying * softly(top + 36 - planeY)
      if (bottom < height) pose.centreY -= isFlying * softly(planeY - bottom + 36)

      if (closeness === 0 || closeness === 1) ways.above.set(0, 0, 0, 0)
      if (strength === 0 || strength === 1) ways.under.set(0, 0, 0, 0)
      if (isEven && closeness < 1) goBack(closeness, above, ways.above)
      if (strength < 1) goBack(strength, under, ways.under)

      const pixel = 2 * slopeOf(pose.fov) / height      // the size of one, at distance 1

      const planeSize = Math.max(0.026 * scaleNow * slimAt(closeness, !isNarrow), 20 * pixel * pose.position.distanceTo(p))
      const planeShown = hasPlane ? clamp01((seconds - script.flying[0] + 0.8) / 0.8) * clamp01((1 - u) / 0.012) * shown : 0
      plane.position.copy(p).addScaledVector(h, planeSize * 0.42)
      plane.quaternion.setFromRotationMatrix(matrix.makeBasis(r, n, back.copy(h).negate()))
      plane.scale.setScalar(planeSize)
      plane.material.opacity = planeShown
      plane.visible = planeShown > 0

      const sunAngle = route.sunAngleAt(u)
      this.night = skyDarkness(sunAngle)
      const dark = clamp01((sunAngle - 100) / 7), beat = (performance.now() % 2000) / 2000
      const flash = Math.max(beat < 0.08 ? Math.sin(beat / 0.08 * Math.PI) : 0, beat >= 0.12 && beat < 0.2 ? Math.sin((beat - 0.12) / 0.08 * Math.PI) : 0)
      lights.forEach((light, i) => {
        light.material.opacity = planeShown * dark * (0.05 + 0.95 * flash)
        light.visible = !isPaper && light.material.opacity > 0
        light.scale.setScalar(planeSize * 0.62)
        light.position.copy(p).addScaledVector(h, planeSize * 0.3).addScaledVector(r, (i ? 0.5 : -0.5) * planeSize)
      })

      const head = u > 0 ? Math.min(1, u + planeSize * 0.3 / (RADIUS * route.km / 6371)) : 0
      flight.show({ told: during(seconds, script.tell), ...now, shown, u: Math.max(u, path), head: Math.max(head, path), close: closeness, isWide: !isNarrow, pixel, eye: pose })
      return closeness
    },

    setPaper(paper) {
      isPaper = paper
      plane.material.map = paper ? planePaperTexture : planeTexture
      plane.material.needsUpdate = true
    },

    dispose() {
      group.removeFromParent()
      plane.geometry.dispose(); plane.material.dispose()
      lights.forEach(light => light.material.dispose())      // sprites all share one geometry
    },
  }
}
