import * as THREE from 'three'
import { latLonToVector3, distanceKm, estimateFlightHours } from './geoUtils.js'
import { getSunAngle, computeMoonSummary } from './solarUtils.js'
import { lightColour, paperColour, skyDarkness } from './lightColours.js'
import { createEndLabels, createTimeLabel } from './sceneUtils.js'
import { createAuroraWings } from './auroraWings.js'
import { createMoonPath } from './moonPath.js'
import { samplePath } from './routeInterpolation.js'

// The flights that play when the site opens, before anything is searched: one after the other,
// in a different order each time. The globe is seen whole, the camera goes down to the plane,
// follows it through the light, and comes back out to show the route in its colours, with when the
// moon and the aurora could be seen on the way; then the globe turns to the next flight.
//
// Everything here follows from one number, the seconds since a flight began, so the camera has no
// momentum of its own to stutter or overshoot. The camera itself is not moved: update() works out
// a pose, and the app applies it for drawing only.

// Real nonstop routes, each on a day and at an hour that give it a sunset, a night and a sunrise, a
// low sun over the land (a high one makes the mountains look flat), and most of them a moonrise that
// the camera sees. After adding one, run tests/opening-flight-test.mjs.
const LONDON = { city: 'London', code: 'LHR', lat: 51.4706, lon: -0.4619 }
const TOKYO = { city: 'Tokyo', code: 'HND', lat: 35.5523, lon: 139.78 }
const VANCOUVER = { city: 'Vancouver', code: 'YVR', lat: 49.1939, lon: -123.184 }
const FRANKFURT = { city: 'Frankfurt', code: 'FRA', lat: 50.0333, lon: 8.5706 }
const NEW_YORK = { city: 'New York', code: 'JFK', lat: 40.6394, lon: -73.7793 }
const PARIS = { city: 'Paris', code: 'CDG', lat: 49.0128, lon: 2.55 }
const DUBAI = { city: 'Dubai', code: 'DXB', lat: 25.2528, lon: 55.3644 }
const LOS_ANGELES = { city: 'Los Angeles', code: 'LAX', lat: 33.9425, lon: -118.408 }
const JOHANNESBURG = { city: 'Johannesburg', code: 'JNB', lat: -26.1392, lon: 28.246 }
const SYDNEY = { city: 'Sydney', code: 'SYD', lat: -33.9461, lon: 151.177 }
const SANTIAGO = { city: 'Santiago', code: 'SCL', lat: -33.393, lon: -70.7858 }
const SAO_PAULO = { city: 'São Paulo', code: 'GRU', lat: -23.4356, lon: -46.4731 }
const SINGAPORE = { city: 'Singapore', code: 'SIN', lat: 1.3502, lon: 103.994 }
const AUCKLAND = { city: 'Auckland', code: 'AKL', lat: -37.0081, lon: 174.792 }

export const FLIGHTS = [
  { from: LONDON, to: TOKYO, departure: '2027-01-15T11:00:00Z' },             // under the aurora
  { from: VANCOUVER, to: FRANKFURT, departure: '2027-12-18T23:00:00Z' },      // moonrise in the aurora, then the mountains of Greenland by its light
  { from: NEW_YORK, to: PARIS, departure: '2027-09-24T22:00:00Z' },           // a crescent moon rises in the aurora
  { from: DUBAI, to: LOS_ANGELES, departure: '2027-12-20T10:00:00Z' },        // over the pole, with two sunsets and a half moon
  { from: JOHANNESBURG, to: SYDNEY, departure: '2027-07-23T15:00:00Z' },      // moonrise next to the southern aurora
  { from: SYDNEY, to: SANTIAGO, departure: '2027-07-24T05:30:00Z' },          // moonrise over the South Pacific, and the Andes in the afternoon
  { from: SAO_PAULO, to: JOHANNESBURG, departure: '2027-09-20T20:30:00Z' },   // moonlight on the South Atlantic
  { from: SINGAPORE, to: AUCKLAND, departure: '2027-08-21T10:00:00Z' },       // across the equator, with a moonrise over Indonesia
]

// ---------- the script, in seconds ----------

const PACE = 0.9                 // of everything below: under 1 it all goes slower
const KM_PER_SECOND = 300        // the same for every flight, so long ones take longer
const TAKE_OFF = 4.4
const TURN = 7                   // from one flight to the next
const SPEED_UP = 5, SLOW_DOWN = 7      // the first and last seconds in the air
const DRAW = [0.2, 2.6]          // the route draws itself on the whole globe
const CLOSE_IN = [0.4, 8.6]      // down to the plane at the departure

/** The rest depends on when the plane lands. Moves of the camera are [starts, ends, value]. */
function writeScript(km, side, isAuroraInView) {
  const landing = TAKE_OFF + km / KM_PER_SECOND + (SPEED_UP + SLOW_DOWN) / 2
  return {
    flying: [TAKE_OFF, landing],
    pullOut: [landing - 8, landing + 2.5],        // back out, to see the whole route in its colours
    tell: [landing + 1.5, landing + 5],           // the moon and the aurora are drawn along the route
    getNext: landing + 5.2,                       // while nothing moves, the next flight is prepared
    still: landing + 6,                           // the moment shown when motion is switched off
    turn: [landing + 9.5, landing + 9.5 + TURN],        // the colours fade, and the globe and the sun turn to the next flight
    length: landing + 9.5 + TURN,

    // Where the camera stands around the plane: degrees to one side of straight behind it, degrees
    // above it, and distance. Once behind the plane it stays on that side, and only drifts.
    around: [[122 * side], [5, 16, (isAuroraInView ? 32 : 14) * side], [16, landing - 3, (isAuroraInView ? 44 : 26) * side]],
    above: [[42], [5, 15, 29], [15, landing - 5, 31]],
    away: [[0.56], [5, 14, 0.64], [14, landing - 5, 0.72]],
  }
}

const clamp01 = (x) => Math.min(1, Math.max(0, x))
/** From 0 to 1 with no jolt at either end: speed and acceleration both start and stop at zero. */
const ease = (x) => { const t = clamp01(x); return t * t * t * (t * (6 * t - 15) + 10) }
const during = (t, [start, end]) => ease((t - start) / (end - start))
const follow = (t, [[first], ...moves]) => {
  let value = first, before = first
  for (const [start, end, next] of moves) {
    value += (next - before) * during(t, [start, end])
    before = next
  }
  return value
}
const mix = (a, b, t) => a + (b - a) * t

/** How far along the flight: speeds up over the first seconds, slows down over the last. */
const travelled = (t, [start, end]) => {
  const area = (x) => { const c = clamp01(x); return c ** 6 - 3 * c ** 5 + 2.5 * c ** 4 + Math.max(0, x - 1) }
  const at = (s) => SPEED_UP * area((s - start) / SPEED_UP) - SLOW_DOWN * area((s - end + SLOW_DOWN) / SLOW_DOWN)
  return clamp01(at(Math.min(t, end)) / at(end))
}

const inHours = (ms) => { const minutes = Math.round(ms / 60_000); return `${Math.floor(minutes / 60)}h ${minutes % 60}m` }

// ---------- a route, its light and how to look at it ----------

const RADIUS = 2.01
const _place = new THREE.Vector3()
const latLonOf = ({ x, y, z }) => ({ lat: Math.asin(y) * 180 / Math.PI, lon: Math.atan2(z, -x) * 180 / Math.PI - 180 })
/** Half the width of the whole globe on screen, in pixels, when it is seen from afar. */
const halfOnScreen = (width, height) => Math.min(0.45 * height, 0.46 * width)

export function layOut({ from, to, departure }) {
  const start = latLonToVector3(from.lat, from.lon, 1), end = latLonToVector3(to.lat, to.lon, 1)
  const angle = start.angleTo(end)
  const leaves = Date.parse(departure), lasts = estimateFlightHours(distanceKm(from, to)) * 3_600_000

  const pointAt = (u, out) => out.copy(start).multiplyScalar(Math.sin((1 - u) * angle)).addScaledVector(end, Math.sin(u * angle)).normalize()
  const headingAt = (u, out) => out.copy(start).multiplyScalar(-Math.cos((1 - u) * angle)).addScaledVector(end, Math.cos(u * angle)).normalize()
  const lightAt = (u, read) => {
    const { lat, lon } = latLonOf(pointAt(u, _place))
    return read(lat, lon, new Date(leaves + u * lasts))
  }
  const sunAngleAt = (u) => lightAt(u, getSunAngle)

  // Sunsets and sunrises, found in hundredths of the way like in the app, for the same times
  const changes = []
  let darkest = 0.5, darkestSun = 0
  for (let i = 1, wasDay = sunAngleAt(0.005) < 96; i < 100; i++) {
    const u = (i + 0.5) / 100, sun = sunAngleAt(u), isDay = sun < 96
    if (isDay !== wasDay) changes.push({ u: i / 100, type: isDay ? 'sunrise' : 'sunset', time: inHours(Math.floor(i / 100 * lasts / 60_000) * 60_000) })
    if (sun > darkestSun) { darkestSun = sun; darkest = u }
    wasDay = isDay
  }

  // From afar the globe is seen from almost above the middle of the route, with north up, but
  // rolled towards a level route so that the panel doesn't cover one of its ends
  const middle = pointAt(0.5, new THREE.Vector3())
  const left = new THREE.Vector3().crossVectors(middle, headingAt(0.5, new THREE.Vector3()))
  const side = left.y >= 0 ? 1 : -1                               // the camera looks north: from the right of the plane, or its left
  const level = left.clone().multiplyScalar(side)
  const north = new THREE.Vector3(0, 1, 0).addScaledVector(middle, -middle.y).normalize()
  const roll = Math.atan2(new THREE.Vector3().crossVectors(north, level).dot(middle), north.dot(level))
  const latitude = Math.abs(Math.asin(middle.y)) * 180 / Math.PI
  const most = (35 + 3 * Math.max(0, latitude - 60)) * Math.PI / 180      // near a pole north says little
  const up = north.applyAxisAngle(middle, Math.min(most, Math.max(-most, roll)))
  const eye = middle.clone().multiplyScalar(Math.cos(0.1)).addScaledVector(up, Math.sin(0.1))      // the route a little below the middle of the screen
  const fromAfar = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eye, new THREE.Vector3(), up))

  // The aurora is towards the nearer pole: north of northern flights, where the camera looks. On
  // southern ones the camera stays closer to straight behind, to have it in view as well
  const isAuroraInView = pointAt(darkest, new THREE.Vector3()).y > 0

  return {
    from, to, angle, leaves, lasts, pointAt, headingAt, sunAngleAt, changes, fromAfar, side,
    script: writeScript(distanceKm(from, to), side, isAuroraInView),
    title: `${from.city} to ${to.city}`,
    date: new Date(leaves).toLocaleString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }),
  }
}

// ---------- the line ----------

// One ribbon that always faces the camera: flown, it has the colours of the light and a soft glow
// that is strongest behind the plane; still to fly, it is the same thin line as every other route.
const LINE_VERTEX = `
  uniform float uPixel;
  attribute vec3 heading; attribute float side; attribute float along; attribute vec3 light; attribute vec3 paper;
  varying float vAcross; varying float vAlong; varying float vFar; varying float vSeen; varying float vDay; varying vec3 vLight; varying vec3 vPaper;
  void main() {
    vec3 toEye = cameraPosition - position;
    vFar = uPixel * length(toEye);                  // the size of one pixel there
    float reach = max(0.026, 11.0 * vFar);
    vAcross = side * reach;
    vAlong = along; vLight = light; vPaper = paper;
    vDay = smoothstep(0.25, 0.8, light.g);
    vSeen = smoothstep(0.02, 0.2, dot(normalize(toEye), normalize(position)));    // sinks behind the horizon
    vec3 p = position + normalize(cross(heading, toEye)) * vAcross;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`
const LINE_FRAGMENT = `
  uniform float uHead; uniform float uDrawn; uniform float uShown; uniform float uPaper;
  varying float vAcross; varying float vAlong; varying float vFar; varying float vSeen; varying float vDay; varying vec3 vLight; varying vec3 vPaper;
  float line(float half_) { return 1.0 - smoothstep(half_ - 0.6 * vFar, half_ + 0.6 * vFar, abs(vAcross)); }
  void main() {
    float reach = max(0.026, 11.0 * vFar);
    float flown = smoothstep(0.0, 0.0035, uHead - vAlong);       // comes out from under the plane
    vec3 thinColour = vec3(uPaper > 0.5 ? 0.1 : 1.0);
    float thin = line(0.55 * vFar) * 0.5 * step(vAlong, uDrawn) * (1.0 - flown);
    float thick = line(max(0.0024, 1.5 * vFar)) * flown;
    float behind = exp(-(uHead - vAlong) * 16.0);
    vec3 light = uPaper > 0.5 ? vPaper : vLight;
    float fall = max(0.0, 1.0 - abs(vAcross) / reach);
    vec3 hue = vLight / max(0.2, max(vLight.r, max(vLight.g, vLight.b)));
    float start = smoothstep(0.0, 0.03, uHead - vAlong);
    vec3 glow = hue * fall * fall * fall * (0.2 + 0.5 * behind) * mix(1.0, 0.5, vDay) * start * flown * (1.0 - uPaper);
    vec3 core = mix(light, mix(hue, vec3(1.0), 0.25), 0.7 * behind * (1.0 - uPaper));      // the night is dark blue: lighter near the plane, to be seen
    float a = max(thin, thick);
    vec3 colour = thinColour * thin * (1.0 - thick) + core * thick + glow * (1.0 - thick);
    gl_FragColor = vec4(colour, a) * uShown * vSeen;
  }
`

function createLine({ pointAt, headingAt, sunAngleAt }) {
  const count = 700
  const position = [], heading = [], side = [], along = [], light = [], paper = [], index = []
  const p = new THREE.Vector3(), h = new THREE.Vector3()
  for (let i = 0; i <= count; i++) {
    const u = i / count
    pointAt(u, p).multiplyScalar(RADIUS)
    headingAt(u, h)
    const angle = sunAngleAt(u), isSunset = sunAngleAt(Math.min(1, u + 0.002)) > angle
    const c = lightColour(angle, isSunset), bw = paperColour(angle)
    for (const s of [-1, 1]) {
      position.push(p.x, p.y, p.z); heading.push(h.x, h.y, h.z); side.push(s); along.push(u)
      light.push(c.r, c.g, c.b); paper.push(bw.r, bw.g, bw.b)
    }
    if (i < count) { const k = i * 2; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) }
  }
  const geometry = new THREE.BufferGeometry()
  const set = (name, values, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size))
  set('position', position, 3); set('heading', heading, 3); set('side', side, 1)
  set('along', along, 1); set('light', light, 3); set('paper', paper, 3)
  geometry.setIndex(index)

  const material = new THREE.ShaderMaterial({
    uniforms: { uPixel: { value: 0.001 }, uHead: { value: 0 }, uDrawn: { value: 0 }, uShown: { value: 1 }, uPaper: { value: 0 } },
    vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}

// ---------- one flight in the scene ----------

function createFlight(route, isPaper, warmUp, seeAurora) {
  const group = new THREE.Group()
  const line = createLine(route)
  group.add(line)

  // The two cities, and the moments when the light changes (as on every other flight)
  const dots = [route.from, route.to].map(({ lat, lon }) => {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 16), new THREE.MeshBasicMaterial({ transparent: true }))
    dot.position.copy(latLonToVector3(lat, lon, RADIUS))
    group.add(dot)
    return dot
  })

  let labels = [], times = [], request = 0, isDisposed = false
  const makeLabels = async () => {
    const points = Array.from({ length: 101 }, (_, i) => route.pointAt(i / 100, new THREE.Vector3()).multiplyScalar(RADIUS))
    const made = await createEndLabels(points, route.from.code, route.to.code)
    if (isDisposed) return made.forEach(label => label.material.dispose())
    labels = made
    for (const label of labels) {
      label.visible = false
      group.add(label)
      warmUp(label.material.uniforms.uInk.value)
      warmUp(label)
    }
  }
  makeLabels()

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
      sprite.center.set(0.5, -0.15)      // over the line
      route.pointAt(route.changes[i].u, sprite.position).multiplyScalar(RADIUS)
      group.add(sprite)
      warmUp(sprite.material.map)
    })
  }

  // When the moon and the aurora could be seen on the way: shown at the end, from afar. The globe is
  // smaller then than when a flight is searched, so they are drawn larger
  const half = halfOnScreen(globalThis.innerWidth ?? 1440, globalThis.innerHeight ?? 900)
  const scale = (6 + half / 120) / (0.0175 * half)
  const count = 480, moments = Array.from({ length: count }, (_, i) => route.leaves + (i + 0.5) / count * route.lasts)
  const moonPath = createMoonPath({
    perPoint: computeMoonSummary(moments.map((ms, i) => ({ ...latLonOf(route.pointAt((i + 0.5) / count, _place)), time: new Date(ms) })), route.leaves, route.lasts)?.perPoint ?? [],      // none when the moon is never up
    pointAt: u => route.pointAt(u, new THREE.Vector3()).multiplyScalar(RADIUS),
    headingAt: u => route.headingAt(u, new THREE.Vector3()),
    scale,
  })
  moonPath.show(0, isPaper)
  group.add(moonPath.group)
  warmUp(moonPath.group)

  let wings = null
  const asFlight = { departure: route.from, arrival: route.to, departureTime: new Date(route.leaves), flightDurationMs: route.lasts }
  seeAurora?.(samplePath(asFlight, null, 1, count)).then(samples => {
    if (isDisposed) return
    wings = createAuroraWings({ samples, km: distanceKm(route.from, route.to), scale })
    wings.setPaper(isPaper)
    wings.mesh.name = 'opening-aurora-wings'
    wings.mesh.visible = false
    wings.mesh.renderOrder = -0.5      // over the oval, under the path
    group.add(wings.mesh)
    warmUp(wings.mesh)
  }, () => {})

  const flight = {
    group, route,

    setPaper(paper) {
      isPaper = paper
      line.material.uniforms.uPaper.value = paper ? 1 : 0
      dots.forEach(dot => dot.material.color.setHex(paper ? 0x1a1a1a : 0xe0e0e0))
      makeTimes()
      wings?.setPaper(paper)
    },

    /** @param {number} head - how far the coloured line goes, up to the plane's tail */
    show({ seconds, u, head, strength, close, pixel, eye, isStill, layers }) {
      const [turn] = route.script.turn
      const shown = strength * (isStill ? 1 : 1 - during(seconds, [turn, turn + 2.2]))
      const drawn = isStill ? 1 : during(seconds, DRAW)
      const { uniforms } = line.material
      uniforms.uPixel.value = pixel
      uniforms.uHead.value = head
      uniforms.uDrawn.value = drawn
      uniforms.uShown.value = shown

      // The first city comes in at once, the second when the line gets there
      const arrived = (i) => isStill ? 1 : during(seconds, i ? [DRAW[1] - 0.3, DRAW[1] + 0.5] : [0, 0.8])
      dots.forEach((dot, i) => {
        dot.scale.setScalar(Math.max(0.004, 3.2 * pixel * eye.distanceTo(dot.position)))
        dot.material.opacity = shown * arrived(i)
        dot.visible = dot.material.opacity > 0
      })

      // Names and times belong to the view from afar
      const named = (1 - ease(close * 2.2)) * shown
      labels.forEach((label, i) => {
        label.material.opacity = named * arrived(i)
        label.visible = label.material.opacity > 0
      })
      times.forEach((sprite, i) => {
        const tall = 19 * pixel * eye.distanceTo(sprite.position)      // as on a flight that is searched
        sprite.scale.set(tall * 3, tall, 1)
        sprite.material.opacity = named * clamp01((u - route.changes[i].u) / 0.02)
        sprite.visible = sprite.material.opacity > 0
      })

      const told = isStill ? 1 : during(seconds, route.script.tell)
      moonPath.show(told, isPaper, shown * layers.moon)
      if (wings) {
        wings.setProgress(told)
        wings.setOpacity(shown * layers.aurora)
        wings.mesh.visible = told > 0 && shown * layers.aurora > 0
      }
    },

    dispose() {
      isDisposed = true
      request++
      group.removeFromParent()
      removeTimes()
      labels.forEach(label => label.material.dispose())
      moonPath.dispose()
      wings?.dispose()
      for (const mesh of [line, ...dots]) { mesh.geometry.dispose(); mesh.material.dispose() }
    },
  }
  flight.setPaper(isPaper)
  return flight
}

// ---------- all of them ----------

/** Deals the numbers below count in a random order, then again: never the same twice in a row. */
export function createDeck(count, random = Math.random) {
  let deck = [], last = -1
  return () => {
    if (deck.length === 0) {
      deck = Array.from({ length: count }, (_, i) => i)
      for (let i = count - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1)), swapped = deck[i]
        deck[i] = deck[j]
        deck[j] = swapped
      }
      if (deck.at(-1) === last) deck.unshift(deck.pop())
    }
    last = deck.pop()
    return last
  }
}

/**
 * @param {THREE.Texture} planeTexture
 * @param {THREE.Texture} planePaperTexture
 * @param {THREE.Texture} glowTexture - for the lights on the wings
 * @param {(thing: THREE.Texture | THREE.Object3D) => void} [warmUp] - sends a texture, or what draws an object, to the graphics card before it is needed
 * @param {(path: { points: number[][], times: number[] }) => Promise<Array>} [seeAurora] - see auroraAlong.js
 * @param {boolean} isStill - no motion: a finished flight, seen whole
 * @param {() => number} [draw] - picks the next of FLIGHTS
 */
export function createOpeningFlight({ planeTexture, planePaperTexture, glowTexture, warmUp = () => {}, seeAurora, isStill = false, draw = createDeck(FLIGHTS.length) }) {
  const group = new THREE.Group()
  group.name = 'opening-flight'
  group.visible = false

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
  const getFlight = () => createFlight(layOut(FLIGHTS[draw()]), isPaper, warmUp, seeAurora)
  let flight = getFlight(), next = null, previous = null
  group.add(flight.group)
  const goOn = () => {
    // The old flight is thrown away later, at a quiet moment. With it would go its shaders, and
    // the new one would have to wait for the same ones to be compiled again
    previous?.dispose()
    previous = flight
    previous.group.removeFromParent()
    flight = next ?? getFlight()
    next = null
    group.add(flight.group)
  }

  let seconds = isStill ? flight.route.script.still : 0
  let closeness = 0, presence = 0, darkness = 0
  let strength = 0, from = 0, to = 0, sinceChange = 0, changeMs = 1
  const isTurning = () => next !== null && seconds >= flight.route.script.turn[0]

  const pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: 50, centreY: 0.5 }
  const p = new THREE.Vector3(), n = new THREE.Vector3(), h = new THREE.Vector3(), r = new THREE.Vector3(), up = new THREE.Vector3()
  const eye = new THREE.Vector3(), farEye = new THREE.Vector3(), target = new THREE.Vector3(), back = new THREE.Vector3(), seen = new THREE.Vector3()
  const matrix = new THREE.Matrix4(), afar = new THREE.Quaternion(), turn = new THREE.Quaternion(), whole = new THREE.Quaternion()
  const centre = new THREE.Vector3(), upwards = new THREE.Vector3(0, 1, 0)

  const opening = {
    group,
    pose,
    /** 0 to 1: how much of the picture is this flight, and how much the app's own view. */
    get strength() { return strength },
    /** 0 from afar, 1 beside the plane. */
    get closeness() { return closeness * strength },
    /** 0 to 1: how dark the sky is where the plane is. From afar it is always 0, as part of the globe is in daylight. */
    get darkness() { return darkness * strength },
    /** 0 to 1: how much there is of what belongs to one flight only, like its moon. */
    get presence() { return presence * strength },
    get isOver() { return to === 0 && strength === 0 },
    get isEnding() { return to === 0 },
    get isMoving() { return !opening.isOver && (!isStill || strength !== to) },
    /** When the flight on show leaves (ms). It changes as the globe starts turning to the next one. */
    get departure() { return (isTurning() ? next : flight).route.leaves },
    /** How long the globe takes to turn to the next flight (ms). */
    turnMs: TURN / PACE * 1000,
    /** The moment to light the globe for (ms). */
    get time() { return isTurning() ? next.route.leaves : flight.route.leaves + travelled(seconds, flight.route.script.flying) * flight.route.lasts },
    get caption() {
      const { title, date } = (isTurning() && seconds > flight.route.script.turn[0] + 2.2 ? next : flight).route
      return { title, line: date }
    },

    begin(ms = 0) {
      if (strength === 0 && seconds > 0) {
        goOn()
        seconds = isStill ? flight.route.script.still : 0
      }
      from = ms ? strength : 1; to = 1; sinceChange = 0; changeMs = ms || 1
      strength = from
      group.visible = true
    },
    end(ms = 1700) {
      from = strength; to = 0; sinceChange = 0; changeMs = ms
    },

    /**
     * @param {number} ms - since the last update
     * @param {boolean} isWaiting - holds the flight at its start, while the rest of the globe loads
     * @param {{ width: number, height: number, panelBottom: number }} screen - in pixels
     * @param {{ moon: number, aurora: number }} [layers] - 0 when switched off, 1 when on
     */
    update(ms, isWaiting, { width, height, panelBottom }, layers = { moon: 1, aurora: 1 }) {
      sinceChange += ms
      strength = from + (to - from) * ease(sinceChange / changeMs)
      if (opening.isOver) { group.visible = false; return }

      if (!isStill && !isWaiting) seconds += Math.min(ms, 50) / 1000 * PACE      // after a hiccup, carry on instead of jumping
      if (!isStill && seconds >= flight.route.script.getNext && !next) {
        previous?.dispose()
        previous = null
        next = getFlight()
      }
      if (seconds >= flight.route.script.length) { seconds -= flight.route.script.length; goOn() }

      const { route } = flight, { script } = route
      const u = travelled(seconds, script.flying)
      const close = isStill ? 0 : during(seconds, CLOSE_IN) * (1 - during(seconds, script.pullOut))
      closeness = close
      presence = isStill ? 1 : during(seconds, [0, 2]) * (1 - during(seconds, [script.turn[0], script.turn[0] + 2.2]))
      const freeTop = Math.min(panelBottom / height, 0.6)
      const isNarrow = width < height

      // From afar: the whole globe in the middle of the screen
      const size = halfOnScreen(width, height)
      const farFov = 34, farHalf = Math.tan(farFov / 2 * Math.PI / 180)
      const away = 2 / Math.sin(Math.atan(size / (height / 2) * farHalf))
      afar.copy(route.fromAfar)
      if (isTurning()) afar.slerp(next.route.fromAfar, during(seconds, script.turn))
      if (!isStill) afar.multiply(turn.setFromAxisAngle(upwards, -4 * Math.cos(seconds / script.length * 2 * Math.PI) * Math.PI / 180))
      farEye.set(0, 0, 1).applyQuaternion(afar)

      // Close by: around the plane
      route.pointAt(u, n); route.headingAt(u, h); r.crossVectors(h, n)
      p.copy(n).multiplyScalar(RADIUS + 0.012)
      const aside = follow(seconds, script.around) * Math.PI / 180, above = follow(seconds, script.above) * Math.PI / 180
      const distance = follow(seconds, script.away) * (isNarrow ? 1.2 : 1)
      eye.copy(p)
        .addScaledVector(h, -distance * Math.cos(above) * Math.cos(aside))
        .addScaledVector(r, distance * Math.cos(above) * Math.sin(aside))
        .addScaledVector(n, distance * Math.sin(above))

      // Between the two: the direction turns, the height above the ground shrinks by equal shares
      const altitude = Math.exp(mix(Math.log(away - 2), Math.log(eye.length() - 2), close))
      eye.normalize()
      whole.setFromUnitVectors(farEye, eye)
      turn.identity().slerp(whole, close)
      pose.position.copy(farEye).applyQuaternion(turn).multiplyScalar(2 + altitude)
      target.copy(p).addScaledVector(h, 0.10).multiplyScalar(close)
      up.copy(upwards).applyQuaternion(afar).multiplyScalar(1 - close).addScaledVector(n, close).normalize()
      back.copy(pose.position).sub(target).normalize()
      pose.quaternion.setFromRotationMatrix(matrix.lookAt(back, centre, up))
      pose.fov = mix(farFov, isNarrow ? 62 : 52, close)
      pose.centreY = mix(0.5, mix(freeTop, 1, isNarrow ? 0.36 : 0.38), close)

      // The plane would pass behind the panel on the way in and out: move everything down, gently
      const isFlying = isStill ? 0 : during(seconds, [2, TAKE_OFF]) * (1 - during(seconds, [script.flying[1] - 2, script.flying[1] + 1]))
      seen.copy(p).sub(pose.position).applyQuaternion(turn.copy(pose.quaternion).invert())
      const planeY = pose.centreY * height + seen.y / seen.z * height / 2 / Math.tan(pose.fov / 2 * Math.PI / 180)
      const covered = panelBottom + 36 - planeY
      pose.centreY += isFlying * (covered + Math.hypot(covered, 40)) / 2 / height

      const pixel = 2 * Math.tan(pose.fov / 2 * Math.PI / 180) / height      // the size of one, at distance 1

      const planeSize = Math.max(0.026, 20 * pixel * pose.position.distanceTo(p))
      const planeShown = isStill ? 0 : clamp01((seconds - TAKE_OFF + 0.8) / 0.8) * clamp01((1 - u) / 0.012) * strength
      plane.position.copy(p).addScaledVector(h, planeSize * 0.42)
      plane.quaternion.setFromRotationMatrix(matrix.makeBasis(r, n, back.copy(h).negate()))
      plane.scale.setScalar(planeSize)
      plane.material.opacity = planeShown
      plane.visible = planeShown > 0

      const sunAngle = route.sunAngleAt(u)
      darkness = close * skyDarkness(sunAngle)
      const dark = clamp01((sunAngle - 100) / 7), beat = (performance.now() % 2000) / 2000
      const flash = Math.max(beat < 0.08 ? Math.sin(beat / 0.08 * Math.PI) : 0, beat >= 0.12 && beat < 0.2 ? Math.sin((beat - 0.12) / 0.08 * Math.PI) : 0)
      lights.forEach((light, i) => {
        light.material.opacity = planeShown * dark * (0.05 + 0.95 * flash)
        light.visible = !isPaper && light.material.opacity > 0
        light.scale.setScalar(planeSize * 0.62)
        light.position.copy(p).addScaledVector(h, planeSize * 0.3).addScaledVector(r, (i ? 0.5 : -0.5) * planeSize)
      })

      const head = u > 0 ? Math.min(1, u + planeSize * 0.3 / (RADIUS * route.angle)) : 0
      flight.show({ seconds, u, head, strength, close, pixel, eye: pose.position, isStill, layers })
    },

    setPaper(paper) {
      if (paper === isPaper) return
      isPaper = paper
      plane.material.map = paper ? planePaperTexture : planeTexture
      plane.material.needsUpdate = true
      flight.setPaper(paper)
      next?.setPaper(paper)
    },

    dispose() {
      flight.dispose()
      next?.dispose()
      previous?.dispose()
      group.removeFromParent()
      plane.geometry.dispose(); plane.material.dispose()
      lights.forEach(light => light.material.dispose())      // sprites all share one geometry
    },
  }
  return opening
}
