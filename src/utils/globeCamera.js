import * as THREE from 'three'
import { getFlightScale, latLonToVector3, sizeOnScreen, distanceFor, fovFor, slopeOf, halfOnScreen } from './geoUtils.js'
import { ease, mix, moveToMiddle } from './flightScene.js'
import { LABEL } from './sceneUtils.js'

export const USUAL_FOV = 75
const ROOM = 0.2                 // how much the controls may change the distance once it is set
const FASTEST = 60               // degrees a second
const NORTH = new THREE.Vector3(0, 1, 0)
const BAR = 100, PANEL = 360     // pixels at the top and at the bottom of a wide screen where a level route shouldn't be: the search pill, and the panel of the flight

// A view of the globe is { quaternion, up, distance, fov }. The camera looks at the centre; up is the
// axis that the globe turns around when it is dragged sideways: north, or level with a route.

/**
 * @param {THREE.Vector3} direction - from the centre of the globe to the camera
 * @param {{ up?: THREE.Vector3, distance: number, fov?: number }} options
 */
export function viewFrom(direction, { up = NORTH, distance, fov = USUAL_FOV }) {
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(direction, new THREE.Vector3(), up))
  return { quaternion, up: up.clone(), distance, fov }
}

/** A city from a little to the south, with north up. */
export function viewOfCity({ lat, lon }, distance) {
  return viewFrom(latLonToVector3(Math.max(-85, lat - 10), lon, 1), { distance })
}

/** On the way from one view to another: by an even turn, and by equal steps in how large the globe is. */
export function between(from, to, share) {
  const fov = mix(from.fov, to.fov, share)
  const size = Math.exp(mix(Math.log(sizeOnScreen(from.distance, from.fov)), Math.log(sizeOnScreen(to.distance, to.fov)), share))
  return {
    quaternion: from.quaternion.clone().slerp(to.quaternion, share), up: from.up.clone().lerp(to.up, share), distance: distanceFor(size, fov), fov,
    centreY: mix(from.centreY ?? 0.5, to.centreY ?? 0.5, share),
  }
}

/**
 * A whole route, a little above the middle of the screen, with the globe as large as for any other
 * route of that length. On a very long one the camera is farther away and sees less wide, so that
 * both ends are on this side of the globe while it stays as large. Only where the screen is too
 * narrow for the route the globe gets smaller, but not smaller than the whole globe of the opening
 * flights, unless the labels of the airports would be cut.
 *
 * On a screen that is wider than tall the route is level, and goes up if a bend in it would be behind
 * the panel at the bottom. On an upright one it leans, towards the
 * corners of the room between the top of the screen and the panel at the bottom: there is more of
 * it that way, and the globe can stay larger than the screen is wide. The end that is further north
 * goes up, or the arrival on a route from east to west.
 *
 * @param {object} route - from layOut
 * @param {{ width: number, height: number }} screen - in pixels
 * @param {object} [options]
 * @param {number} [options.at] - the place to look at, as a share of the path, instead of the middle of the route: then the globe is as large as it can be
 * @param {{ top: number, bottom: number }} [options.room] - where a leaning route goes, in shares of the height, clear of the panels
 * @param {number} [options.centreY] - where the middle of the globe is on the screen, as a share of the height
 * @param {number} [options.leaning] - 1 to go to the corners of the room, 0 to be level. If left out: 0 on a square screen, 1 on one twice as tall as wide
 * @param {number} [options.fov] - how wide the camera sees at most: less, from farther away, shows a larger globe for the same length of route
 * @param {number} [options.largest] - of the globe, see sizeOnScreen
 */
export function viewOfRoute({ km, pointAt, guideAt, centre, level }, { width, height }, {
  at, room = { top: 0.12, bottom: 0.62 }, centreY = 0.5, leaning = Math.min(1, Math.max(0, (1 - width / height) / 0.5)),
  fov: widest = USUAL_FOV, largest = sizeOnScreen(getFlightScale(km).cameraRadius, USUAL_FOV),
} = {}) {
  const HIGH = centreY - (room.top + room.bottom) / 2                  // of the height: how far the route is above the middle of the globe
  const MARGIN = Math.min(80, width * 0.14), EDGE = 6, RIM = 8         // pixels to the sides of the screen, from the route and from its labels; degrees from the edge of the globe
  const places = Array.from({ length: 17 }, (_, i) => pointAt(i / 16, new THREE.Vector3()))

  const along = new THREE.Vector3().crossVectors(level, centre).normalize()      // to the right, when the route is level
  const isRightUp = Math.abs(along.y) > 0.15 ? along.y > 0 : places.at(-1).dot(along) > places[0].dot(along)

  const smallest = Math.min(largest, halfOnScreen(width, height) / (height / 2))
  const corners = Math.atan2((room.bottom - room.top) / 2 * height, width / 2 - MARGIN)
  const eye = new THREE.Vector3(), right = new THREE.Vector3(), upright = new THREE.Vector3()

  // The middle of the picture and up, for a route that leans so much. A path with a bend has another middle at every angle
  const frames = new Map()
  const frameFor = (lean) => {
    if (!frames.has(lean)) {
      const up = level.clone().multiplyScalar(Math.cos(lean)).addScaledVector(along, (isRightUp ? 1 : -1) * Math.sin(lean)).normalize(), middle = centre.clone()
      if (at !== undefined) guideAt(at, middle, new THREE.Vector3())
      else if (lean) moveToMiddle(places, middle, (middle) => up.addScaledVector(middle, -up.dot(middle)).normalize())
      frames.set(lean, { middle, up })
    }
    return frames.get(lean)
  }

  /** The route leaning so much, and so far above the middle of a globe of this size: the view, and whether it fits. */
  const look = (lean, high, size) => {
    const { middle, up } = frameFor(lean)
    let distance = distanceFor(size, widest), fov = widest, low = 0, farthest = 0
    for (let i = 0; i < 6; i++) {
      low = Math.asin(Math.min(0.9, 2 * high * slopeOf(fov) * (distance - 2 * Math.cos(low)) / 2))
      eye.copy(middle).multiplyScalar(Math.cos(low)).addScaledVector(up, -Math.sin(low)).normalize()
      if (at !== undefined) continue
      farthest = Math.max(...places.map(place => place.angleTo(eye)))
      distance = Math.max(distance, 2 / Math.cos(Math.min(80 * Math.PI / 180, farthest + RIM * Math.PI / 180)))
      fov = fovFor(size, distance)
    }
    right.crossVectors(up, eye).normalize()
    upright.crossVectors(eye, right)
    const onScreen = (way) => places.map(place => place.dot(way) * 2 / (distance - 2 * place.dot(eye)) / slopeOf(fov) * height / 2)      // pixels from the middle of the globe
    const across = onScreen(right), heights = onScreen(upright)
    // Leaning brings one end nearer the edge of the globe: it can't be there, or behind it
    const isInTheRoom = lean === 0 || farthest < 78 * Math.PI / 180 && Math.max(...heights) < (centreY - room.top) * height && Math.min(...heights) > (centreY - room.bottom) * height
    // Its labels too: each goes on from its end, the way the route leaves it
    const areLabelsIn = [[0, 1], [16, 15]].every(([end, next]) => {
      const x = across[end] - across[next], y = heights[end] - heights[next]
      return Math.abs(across[end] + x / Math.hypot(x, y) * (LABEL.width / 2 + LABEL.gap)) + LABEL.width / 2 < width / 2 - EDGE
    })
    const fits = isInTheRoom && areLabelsIn && (size <= smallest || Math.max(...across.map(Math.abs)) < width / 2 - MARGIN)
    return { view: { ...viewFrom(eye, { up, distance, fov }), centreY }, fits, highest: Math.max(...heights), lowest: Math.min(...heights) }
  }
  /** How far a level route is above the middle of the globe: more if it would be behind the panel, as long as there is room above it. */
  const highFor = (size) => {
    let high = HIGH
    for (let i = 0; i < 8 && width > height && at === undefined; i++) {
      const { highest, lowest } = look(0, high, size)
      const up = Math.min(PANEL - height * (1 - centreY) - lowest, height * centreY - BAR - highest)
      if (up < 1) break
      high += up / height
    }
    return high
  }
  const largestThatFits = (lean) => {
    for (let size = largest; ; size = Math.max(smallest, size - 0.02)) {
      const { view, fits } = look(lean, lean ? HIGH : highFor(size), size)
      if (fits || at !== undefined || size === smallest) return { view, fits }
    }
  }

  const first = largestThatFits(corners * leaning)
  if (first.fits || !leaning || at !== undefined) return first.view
  // A route that goes half-way round the world: nearer the middle of the globe, at another angle, or on a
  // globe that is a little smaller. If nothing helps it is level
  for (let size = smallest; size > 0.75 * smallest; size -= 0.02) {
    for (const share of [leaning, 1, 0.75, 0.5]) {
      for (const high of [1, 0.75, 0.5, 0.25, 0]) {
        const { view, fits } = look(corners * share, HIGH * high, size)
        if (fits) return view
      }
    }
  }
  return largestThatFits(0).view
}

/**
 * Moves the camera that the visitor turns the globe with. All its moves go through here, one at a
 * time: each starts and stops gently, by an even turn, and one that begins during another takes
 * over its speed.
 *
 * @param {THREE.PerspectiveCamera} camera
 * @param {OrbitControls} controls
 * @param {(distance: number) => void} onDistance - told when the globe changes size, as the distance at the usual fov
 */
export function createGlobeCamera(camera, controls, onDistance) {
  let move = null
  const up = new THREE.Vector3(), right = new THREE.Vector3()

  const allow = (near, far = near) => {
    controls.minDistance = near - ROOM
    controls.maxDistance = far + ROOM
  }
  const now = () => ({ quaternion: camera.quaternion.clone(), up: camera.up.clone(), distance: camera.position.length(), fov: camera.fov })

  // Where a move is now. If it began during another one, its start goes on moving
  const viewIn = ({ start, before, to, since, lasts }) => between(before ? viewIn(before) : start, to, ease(since / lasts))

  const put = (view) => {
    camera.quaternion.copy(view.quaternion)
    camera.position.set(0, 0, view.distance).applyQuaternion(view.quaternion)
    // The part of it that is upright in the picture, or the controls would roll the camera
    right.set(1, 0, 0).applyQuaternion(view.quaternion)
    up.copy(view.up).addScaledVector(right, -view.up.dot(right))
    if (up.lengthSq() < 0.01) up.set(0, 1, 0).applyQuaternion(view.quaternion)
    camera.up.copy(up.normalize())
    // OrbitControls looks at camera.up only when it is created, and keeps it in these two (Three.js 0.188)
    controls._quat?.setFromUnitVectors(camera.up, NORTH)
    controls._quatInverse?.copy(controls._quat).invert()
    if (camera.fov !== view.fov) {
      camera.fov = view.fov
      camera.updateProjectionMatrix()
    }
    onDistance(distanceFor(sizeOnScreen(view.distance, view.fov), USUAL_FOV))
  }

  const isOnItsWayTo = ({ quaternion, distance, fov }) => move !== null && !move.isRide
    && move.to.quaternion.angleTo(quaternion) < 0.001 && Math.abs(move.to.distance - distance) + Math.abs(move.to.fov - fov) < 0.001

  /** The move that stays with a view that itself moves, also when it is under another one. */
  const getRide = () => {
    let ride = move
    while (ride && !ride.isRide) ride = ride.before
    return ride ?? null
  }

  const globeCamera = {
    get isMoving() { return move !== null && !(move.isRide && move.since >= move.lasts) },
    get isRiding() { return getRide() !== null },

    /**
     * @param {object} view
     * @param {number} [ms] - 0 to be there at once. Far away it takes longer
     * @returns {number} how long it takes
     */
    goTo(view, ms = 1500) {
      if (ms && isOnItsWayTo(view)) return move.lasts - move.since
      const start = now(), degrees = start.quaternion.angleTo(view.quaternion) * 180 / Math.PI
      if (!ms || !move && degrees < 0.01 && Math.abs(start.distance - view.distance) + Math.abs(start.fov - view.fov) < 0.001) {
        move = null
        put(view)
        allow(view.distance)
        return 0
      }
      allow(Math.min(start.distance, view.distance), Math.max(start.distance, view.distance))
      move = { start, before: move, to: view, since: 0, lasts: Math.max(ms, degrees / FASTEST * 1.875 * 1000) }      // 1.875: the middle of a move against its average
      return move.lasts
    },

    /**
     * Goes to a view that itself moves, and stays with it: to be called every frame, with where it is now.
     * It ends with letGo(), or when a move with goTo() is over: that one starts from it, while it goes on.
     * @param {object} view
     * @param {number} [ms] - to get there the first time, as in goTo
     */
    ride(view, ms) {
      const ride = getRide()
      if (ride) {
        ride.to = view
        put(viewIn(move))
        return
      }
      globeCamera.goTo(view, ms)
      move ??= { start: view, before: null, to: view, since: 1, lasts: 1 }
      move.isRide = true
    },

    /** The visitor has taken the globe: stay where it is now. */
    letGo() {
      if (move) allow(camera.position.length())
      move = null
    },

    update(ms) {
      if (!move) return
      for (let m = move; m; m = m.before) {
        m.since += Math.min(ms, 50)
        if (m.before && !m.before.isRide && m.before.since >= m.before.lasts) { m.start = m.before.to; m.before = null }
      }
      put(viewIn(move))
      if (move.since < move.lasts || move.isRide) return
      allow(move.to.distance)
      move = null
    },
  }
  return globeCamera
}
