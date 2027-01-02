import * as THREE from 'three'
import { computeMoonSummary } from './solarUtils.js'
import { distanceFor, halfOnScreen, sizeOnScreen } from './geoUtils.js'
import { between, viewFrom, viewOfRoute } from './globeCamera.js'
import { PACE, layOut, placesAlong, pathOf, createFlight, createStage, travelled, closeAt, during, ease } from './flightScene.js'

// The flights that play when the site opens, before anything is searched: one after the other,
// in a different order each time. The globe is seen whole, the camera goes down to the plane,
// follows it through the light, and comes back out to show the route in its colours, with when the
// moon and the aurora could be seen on the way; then the globe turns to the next flight.
// How each of them looks and moves is in flightScene.js.

// Real nonstop routes, flown all year, so that a search for direct flights finds some. Each is on a day
// and at an hour that give it a sunset, a night and a sunrise, a low sun over the land (a high one makes
// the mountains look flat), and most of them a moonrise that the camera sees. The path is the great
// circle. After adding one, run tests/opening-flight-test.mjs.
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
const SEATTLE = { city: 'Seattle', code: 'SEA', lat: 47.4479, lon: -122.31 }
const REYKJAVIK = { city: 'Reykjavík', code: 'KEF', lat: 63.985, lon: -22.6056 }
const MILAN = { city: 'Milan', code: 'MXP', lat: 45.6306, lon: 8.72811 }
const SHANGHAI = { city: 'Shanghai', code: 'PVG', lat: 31.1434, lon: 121.805 }
const ROME = { city: 'Rome', code: 'FCO', lat: 41.8045, lon: 12.252 }
const NAIROBI = { city: 'Nairobi', code: 'NBO', lat: -1.31889, lon: 36.9282 }
const NEW_DELHI = { city: 'New Delhi', code: 'DEL', lat: 28.5556, lon: 77.0952 }
const COPENHAGEN = { city: 'Copenhagen', code: 'CPH', lat: 55.6179, lon: 12.656 }
const BANGKOK = { city: 'Bangkok', code: 'BKK', lat: 13.6811, lon: 100.747 }
const HONG_KONG = { city: 'Hong Kong', code: 'HKG', lat: 22.3118, lon: 113.915 }
const SEOUL = { city: 'Seoul', code: 'ICN', lat: 37.4691, lon: 126.451 }
const BOGOTA = { city: 'Bogota', code: 'BOG', lat: 4.70159, lon: -74.1469 }
const MADRID = { city: 'Madrid', code: 'MAD', lat: 40.4934, lon: -3.57225 }
const ISTANBUL = { city: 'Istanbul', code: 'IST', lat: 41.2749, lon: 28.7321 }
const TOKYO_NARITA = { city: 'Tokyo', code: 'NRT', lat: 35.7686, lon: 140.389 }
const MEXICO_CITY = { city: 'Mexico City', code: 'MEX', lat: 19.4358, lon: -99.0703 }
const TORONTO = { city: 'Toronto', code: 'YYZ', lat: 43.6759, lon: -79.6294 }
const SAN_FRANCISCO = { city: 'San Francisco', code: 'SFO', lat: 37.6198, lon: -122.375 }
const MUNICH = { city: 'Munich', code: 'MUC', lat: 48.3538, lon: 11.7861 }
const MONTREAL = { city: 'Montréal', code: 'YUL', lat: 45.4678, lon: -73.7423 }

export const FLIGHTS = [
  { from: LONDON, to: TOKYO, departure: '2027-01-15T11:50:00Z' },             // under the aurora
  { from: VANCOUVER, to: FRANKFURT, departure: '2027-12-18T23:00:00Z' },      // moonrise in the aurora, then the mountains of Greenland by its light
  { from: NEW_YORK, to: PARIS, departure: '2027-08-26T22:40:00Z' },           // a crescent moon rises in the aurora
  { from: DUBAI, to: LOS_ANGELES, departure: '2027-12-20T10:30:00Z' },        // over the pole, with two sunsets and a half moon
  { from: JOHANNESBURG, to: SYDNEY, departure: '2027-07-23T15:00:00Z' },      // moonrise next to the southern aurora
  { from: SYDNEY, to: SANTIAGO, departure: '2027-07-24T05:30:00Z' },          // moonrise over the South Pacific, and the Andes in the afternoon
  { from: SAO_PAULO, to: JOHANNESBURG, departure: '2027-09-20T20:30:00Z' },   // moonlight on the South Atlantic
  { from: SINGAPORE, to: AUCKLAND, departure: '2027-08-21T10:20:00Z' },       // across the equator, with a moonrise over Indonesia
  { from: SEATTLE, to: REYKJAVIK, departure: '2027-05-02T02:05:00Z' },        // the Rockies, a short night beside the aurora, and sunrise over Greenland
  { from: MILAN, to: SHANGHAI, departure: '2027-03-30T13:20:00Z' },           // the Alps, then a half moon rises over Russia
  { from: NEW_YORK, to: NAIROBI, departure: '2027-11-18T19:00:00Z' },         // moonlight on the Atlantic, and sunrise over the Sahara
  { from: HONG_KONG, to: VANCOUVER, departure: '2027-10-21T08:25:00Z' },      // moonrise at dusk, then along the aurora
  { from: BOGOTA, to: MADRID, departure: '2027-09-21T21:50:00Z' },            // the Andes at sunset, then moonlight on the Atlantic
  { from: AUCKLAND, to: NEW_YORK, departure: '2027-10-19T04:45:00Z' },        // moonlight on the South Pacific
  { from: COPENHAGEN, to: BANGKOK, departure: '2027-11-20T14:15:00Z' },       // almost all of it in the night, with a moonrise over Russia
  { from: MONTREAL, to: PARIS, departure: '2027-06-26T23:25:00Z' },           // the shortest one, a half moon in a summer night
  { from: SEOUL, to: SEATTLE, departure: '2027-07-25T08:05:00Z' },            // the mountains of Korea, then the moon over the North Pacific
  { from: JOHANNESBURG, to: HONG_KONG, departure: '2027-09-22T10:40:00Z' },   // over Madagascar, with a moonrise on the Indian Ocean
  { from: LOS_ANGELES, to: ISTANBUL, departure: '2027-11-18T21:25:00Z' },     // the moon rises in the aurora
  { from: SAO_PAULO, to: ROME, departure: '2027-07-29T18:20:00Z' },           // a thin moon rises over the Sahara
  { from: SAN_FRANCISCO, to: LONDON, departure: '2027-10-23T00:30:00Z' },     // the Sierra Nevada at sunset, then moonlight in the aurora
  { from: MUNICH, to: SINGAPORE, departure: '2027-11-20T12:25:00Z' },         // the Alps, then a moonrise over Central Asia
  { from: TORONTO, to: NEW_DELHI, departure: '2027-11-20T20:00:00Z' },        // past the pole, with a half moon in the aurora
  { from: TOKYO_NARITA, to: MEXICO_CITY, departure: '2027-05-13T07:50:00Z' }, // along Japan at sunset, and a short night on the Pacific
]

const TURN = 7                   // seconds from one flight to the next
const DRAW = [0.2, 2.6]          // the route draws itself on the whole globe
const END_MS = 3000              // from the opening up to the app's own view
const TURN_MS = 4500             // meanwhile the globe turns to what was searched, and goes on a little longer
const AFAR_FOV = 34              // the whole globe, seen from far away
const DRIFT = { wide: 4, upright: 1 }      // degrees to each side, that the globe turns while it is seen from afar
const LABEL_ROOM = 34            // pixels from an airport to a panel above or below it, with its label between them
const NOTE_ROOM = 76             // pixels that the flight's name takes at the bottom of the screen
const SAMPLES = 480              // places along the route where the moon and the aurora are looked for

/** When things happen after the landing, on top of the flight's own script. */
const endingOf = ({ flying: [, landing] }) => ({
  getNext: landing + 5.2,                       // while nothing moves, the next flight is prepared
  turn: [landing + 9.5, landing + 9.5 + TURN],  // the colours fade, and the globe and the sun turn to the next flight
  length: landing + 9.5 + TURN,
})

/**
 * From afar the globe is seen from almost above the middle of the route, with north up, but rolled
 * towards a level route so that the panel doesn't cover one of its ends.
 *
 * An upright screen has little room for that: there the route leans, as after a flight that was searched,
 * between the search panel and the flight's name. The route has to fit, the globe is larger than the screen.
 *
 * @param {object} route - from layOut
 * @param {{ width: number, height: number, top: number }} screen - in pixels; top is where the search panel ends
 */
export function viewFromAfar(route, { width, height, top }) {
  if (width < height) {
    const bottom = height - NOTE_ROOM - LABEL_ROOM
    const room = { top: Math.min(top + LABEL_ROOM, bottom - 80) / height, bottom: bottom / height }
    return viewOfRoute(route, { width, height }, { room, centreY: (room.top + room.bottom) / 2, leaning: 1, fov: AFAR_FOV, largest: 1.3 })
  }
  const { pointAt, headingAt, side } = route
  const middle = pointAt(0.5, new THREE.Vector3())
  const level = new THREE.Vector3().crossVectors(middle, headingAt(0.5, new THREE.Vector3())).multiplyScalar(side)
  const north = new THREE.Vector3(0, 1, 0).addScaledVector(middle, -middle.y).normalize()
  const roll = Math.atan2(new THREE.Vector3().crossVectors(north, level).dot(middle), north.dot(level))
  const latitude = Math.abs(Math.asin(middle.y)) * 180 / Math.PI
  const most = (35 + 3 * Math.max(0, latitude - 60)) * Math.PI / 180      // near a pole north says little
  const up = north.applyAxisAngle(middle, Math.min(most, Math.max(-most, roll)))
  const eye = middle.clone().multiplyScalar(Math.cos(0.1)).addScaledVector(up, Math.sin(0.1))      // the route a little below the middle of the screen
  return viewFrom(eye, { up, distance: distanceFor(halfOnScreen(width, height) / (height / 2), AFAR_FOV), fov: AFAR_FOV })
}

/** One of FLIGHTS, ready to play. */
export function prepare(plan) {
  const route = layOut({ ...plan, isCalm: true })
  return {
    plan,
    route,
    script: { ...route.script, ...endingOf(route.script) },
    caption: {
      title: `${plan.from.city} to ${plan.to.city}`,
      line: new Date(route.leaves).toLocaleString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }),
    },
  }
}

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
 * @param {object} options
 * @param {THREE.Texture} options.planeTexture
 * @param {THREE.Texture} options.planePaperTexture
 * @param {THREE.Texture} options.glowTexture - for the lights on the wings
 * @param {THREE.PerspectiveCamera} options.camera - the one that the visitor turns
 * @param {object} options.globeCamera - moves it, see globeCamera.js
 * @param {number} options.home - its usual distance from the centre of the globe
 * @param {(thing: THREE.Texture | THREE.Object3D) => void} [options.warmUp] - see createFlight
 * @param {(path: { points: number[][], times: number[] }) => Promise<Array>} [options.seeAurora] - see auroraAlong.js
 * @param {boolean} [options.isStill] - no motion: a finished flight, seen whole
 * @param {() => number} [options.draw] - picks the next of FLIGHTS
 */
export function createOpeningFlight({ planeTexture, planePaperTexture, glowTexture, camera, globeCamera, home, warmUp = () => {}, seeAurora, isStill = false, draw = createDeck(FLIGHTS.length) }) {
  const stage = createStage({ planeTexture, planePaperTexture, glowTexture })
  const { group } = stage
  group.name = 'opening-flight'
  group.visible = false

  let isPaper = false
  let screen = { width: globalThis.innerWidth ?? 1440, height: globalThis.innerHeight ?? 900, top: 0 }
  const look = (prepared) => {
    const at = `${screen.width} ${screen.height} ${Math.round(screen.top)}`
    if (prepared.seenAt !== at) Object.assign(prepared, { seenAt: at, fromAfar: viewFromAfar(prepared.route, screen) })
    return prepared
  }
  const getFlight = () => {
    const prepared = look(prepare(FLIGHTS[draw()])), { route, fromAfar } = prepared
    // The globe is smaller from afar than when a flight is searched, so the moon's line and the
    // aurora's strokes are drawn larger. On upright screens not more than on a laptop, or they
    // would be far from the path
    const half = sizeOnScreen(fromAfar.distance, fromAfar.fov) * screen.height / 2
    const flight = createFlight(route, {
      isPaper, warmUp,
      scale: Math.min((6 + half / 120) / (0.0175 * half), screen.width < screen.height ? 1.4 : Infinity),
      moon: computeMoonSummary(placesAlong(route, SAMPLES), route.leaves, route.lasts)?.perPoint,      // none when the moon is never up
    })
    seeAurora?.(pathOf(route, SAMPLES)).then(flight.setAurora, () => {})
    return { ...prepared, flight, group: flight.group }
  }
  let shown = getFlight(), next = null, previous = null
  group.add(shown.group)
  const goOn = () => {
    // The old flight is thrown away later, at a quiet moment. With it would go its shaders, and
    // the new one would have to wait for the same ones to be compiled again
    previous?.flight.dispose()
    previous = shown
    previous.group.removeFromParent()
    shown = next ?? getFlight()
    next = null
    group.add(shown.group)
  }

  let seconds = isStill ? shown.script.still : 0
  let closeness = 0, presence = 0
  let strength = 0, from = 0, to = 0, sinceChange = 0, changeMs = 1
  const isTurning = () => next !== null && seconds >= shown.script.turn[0]
  const isNextNamed = () => isTurning() && seconds > shown.script.turn[0] + 2.2

  const above = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: AFAR_FOV, centreY: 0.5 }
  const drift = new THREE.Quaternion(), upwards = new THREE.Vector3(0, 1, 0)

  const opening = {
    group,
    pose: stage.pose,
    /** 0 to 1: how much of the picture is this flight, and how much the app's own view. */
    get strength() { return strength },
    /** 0 from afar, 1 beside the plane. */
    get closeness() { return closeness * strength },
    /** 0 to 1: how dark the sky is where the plane is. From afar it is always 0, as part of the globe is in daylight. */
    get darkness() { return stage.night * closeness * strength },
    /** 0 to 1: how much there is of what belongs to one flight only, like its moon. */
    get presence() { return presence * strength },
    /** Whether the plane has landed, and the path tells the rest. */
    get isTold() { return opening.isOver ? false : seconds >= shown.script.flying[1] && !isTurning() },
    get isOver() { return to === 0 && strength === 0 },
    get isEnding() { return to === 0 },
    get isMoving() { return !opening.isOver && (!isStill || strength !== to) },
    /** When the flight on show leaves (ms). It changes as the globe starts turning to the next one. */
    get departure() { return (isTurning() ? next : shown).route.leaves },
    /** How long the globe takes to turn to the next flight (ms). */
    turnMs: TURN / PACE * 1000,
    /** The moment to light the globe for (ms). */
    get time() { return isTurning() ? next.route.leaves : shown.route.leaves + travelled(seconds, shown.script.flying) * shown.route.lasts },
    get caption() { return (isNextNamed() ? next : shown).caption },
    /** The one of FLIGHTS that the caption is about. */
    get plan() { return (isNextNamed() ? next : shown).plan },

    /**
     * @param {boolean} [isAtOnce] - otherwise the globe turns to the first flight, from wherever it is
     * @param {{ width: number, height: number, top: number }} [on] - the screen as it is now, see update
     */
    begin(isAtOnce = false, on = screen) {
      screen = on
      if (strength === 0 && seconds > 0) {
        goOn()
        seconds = isStill ? shown.script.still : 0
      }
      const ms = isAtOnce ? 0 : Math.max(1800, globeCamera.goTo(look(shown).fromAfar))
      from = ms ? strength : 1; to = 1; sinceChange = 0; changeMs = ms || 1
      strength = from
      group.visible = true
    },
    /**
     * Hands the globe over to the app's own view. The camera goes up from where it is, and the globe
     * turns to what was searched meanwhile: straight from one to the other it would fly past the globe.
     * @param {object} [view] - of a city or a route, see globeCamera.js. Without one it stays there
     */
    end(view) {
      const { position, quaternion } = stage.pose
      if (strength === 1) {
        const ahead = new THREE.Vector3(0, 1, -1).applyQuaternion(quaternion)      // what is at the top of the picture stays there
        globeCamera.goTo(viewFrom(position, { up: view && ahead, distance: view?.distance ?? home, fov: view?.fov }), 0)
      }
      if (view) globeCamera.goTo(view, TURN_MS)
      from = strength; to = 0; sinceChange = 0; changeMs = END_MS
    },

    /**
     * @param {number} ms - since the last update
     * @param {boolean} isWaiting - holds the flight at its start, while the rest of the globe loads
     * @param {{ width: number, height: number, top: number }} screen - in pixels; top is where the search panel ends
     * @param {{ moon: number, aurora: number }} [layers] - 0 when switched off, 1 when on
     * @param {object} [under] - what is seen without it: the usual camera, or the pose of a flight that was searched
     */
    update(ms, isWaiting, { width, height, top }, layers = { moon: 1, aurora: 1 }, under = camera) {
      sinceChange += ms
      strength = from + (to - from) * ease(sinceChange / changeMs)
      const isResized = width !== screen.width || height !== screen.height
      screen = { width, height, top }
      if (opening.isOver) { group.visible = false; return }

      if (!isStill && !isWaiting && (to === 0 || strength > 0.95)) seconds += Math.min(ms, 50) / 1000 * PACE      // after a hiccup, carry on instead of jumping
      if (!isStill && seconds >= shown.script.getNext && !next) {
        previous?.flight.dispose()
        previous = null
        next = getFlight()
      }
      if (seconds >= shown.script.length) { seconds -= shown.script.length; goOn() }

      // The search panel may open or close: the view from afar follows only while nobody sees it
      if (isResized || isWaiting || closeness === 1) look(shown)
      if (isResized && next) look(next)

      const { script } = shown
      const fadesOut = 1 - during(seconds, [script.turn[0], script.turn[0] + 2.2])
      closeness = isStill ? 0 : closeAt(seconds, script)
      presence = isStill ? 1 : during(seconds, [0, 2]) * fadesOut

      // From afar the globe drifts a little
      const view = isTurning() ? between(shown.fromAfar, next.fromAfar, during(seconds, script.turn)) : shown.fromAfar
      above.quaternion.copy(view.quaternion)
      if (!isStill) above.quaternion.multiply(drift.setFromAxisAngle(upwards, -DRIFT[width < height ? 'upright' : 'wide'] * Math.cos(seconds / script.length * 2 * Math.PI) * Math.PI / 180))
      above.position.set(0, 0, view.distance).applyQuaternion(above.quaternion)
      above.fov = view.fov
      above.centreY = view.centreY ?? 0.5

      stage.show(shown.flight, seconds, {
        follow: isStill ? 0 : 1, above, under, strength, layers, ms,
        screen: { width, height, top, bottom: height, rest: width < height ? 0.36 : 0.38 },
        hasPlane: !isStill,
        shown: isStill ? 1 : fadesOut,
        // The first airport comes in at once, the second when the line gets there
        drawn: isStill ? 1 : during(seconds, DRAW),
        arrived: isStill ? [1, 1] : [during(seconds, [0, 0.8]), during(seconds, [DRAW[1] - 0.3, DRAW[1] + 0.5])],
      })
    },

    setPaper(paper) {
      if (paper === isPaper) return
      isPaper = paper
      stage.setPaper(paper)
      shown.flight.setPaper(paper)
      next?.flight.setPaper(paper)
    },

    dispose() {
      for (const prepared of [shown, next, previous]) prepared?.flight.dispose()
      stage.dispose()
    },
  }
  return opening
}
