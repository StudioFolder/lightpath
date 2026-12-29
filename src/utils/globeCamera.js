import * as THREE from 'three'
import { getFlightScale, latLonToVector3 } from './geoUtils.js'
import { ease, mix } from './flightScene.js'

const ROOM = 0.2                 // how much the controls may change the distance once it is set
const FASTEST = 60               // degrees a second

const shortest = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180
const placeOf = (position) => {
  const distance = position.length()
  return { latitude: Math.asin(position.y / distance) * 180 / Math.PI, longitude: Math.atan2(position.z, -position.x) * 180 / Math.PI - 180, distance }
}

/** The camera's direction from the centre, to look at a place from a little to the south of it. */
export function southOf(place, degrees, out = new THREE.Vector3()) {
  out.copy(place).normalize()
  const latitude = Math.asin(out.y), around = Math.hypot(out.x, out.z) || 1e-6
  const seen = Math.max(-85 * Math.PI / 180, latitude - degrees * Math.PI / 180)
  return out.set(out.x / around * Math.cos(seen), Math.sin(seen), out.z / around * Math.cos(seen))
}

/**
 * Moves the camera that the visitor turns the globe with. All its moves go through here, one at a
 * time: each starts and stops gently, and one that begins during another takes over its speed.
 *
 * North is always up for this camera, so a move is a change of latitude and longitude. The shortest
 * way over the globe could pass near a pole, where the picture would spin.
 *
 * @param {THREE.PerspectiveCamera} camera
 * @param {OrbitControls} controls
 * @param {(distance: number) => void} onDistance - told whenever the distance changes
 */
export function createGlobeCamera(camera, controls, onDistance) {
  let move = null

  // Where a move is now. If it began during another one, its start goes on moving
  const placeIn = ({ start, before, to, since, lasts }) => {
    const from = before ? placeIn(before) : start, share = ease(since / lasts)
    return {
      latitude: mix(from.latitude, to.latitude, share),
      longitude: from.longitude + shortest(to.longitude - from.longitude) * share,
      distance: 2 + Math.exp(mix(Math.log(from.distance - 2), Math.log(to.distance - 2), share)),      // by equal shares of the height above the ground
    }
  }
  const allow = (near, far = near) => {
    controls.minDistance = near - ROOM
    controls.maxDistance = far + ROOM
  }
  const put = (position) => {
    camera.position.copy(position)
    camera.lookAt(0, 0, 0)
    onDistance(position.length())
  }

  return {
    get isMoving() { return move !== null },

    /**
     * @param {THREE.Vector3} position - around the centre of the globe, which is where the camera looks
     * @param {number} [ms] - 0 to be there at once. Far away it takes longer
     */
    goTo(position, ms = 1500) {
      const start = placeOf(camera.position), to = placeOf(position)
      if (!ms || !move && camera.position.distanceTo(position) < 0.001) {
        move = null
        put(position)
        allow(to.distance)
        return
      }
      const away = Math.hypot(to.latitude - start.latitude, shortest(to.longitude - start.longitude))
      allow(Math.min(start.distance, to.distance), Math.max(start.distance, to.distance))
      move = { start, before: move, to, since: 0, lasts: Math.max(ms, away / FASTEST * 1.875 * 1000) }      // 1.875: the middle of a move against its average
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
        if (m.before && m.before.since >= m.before.lasts) { m.start = m.before.to; m.before = null }
      }
      const { latitude, longitude, distance } = placeIn(move)
      put(latLonToVector3(latitude, longitude, distance))
      if (move.since < move.lasts) return
      allow(move.to.distance)
      move = null
    },
  }
}

/**
 * Where a route is looked at from: its middle, or on phones its departure, a little to the south.
 * @param {object} route - from layOut
 */
export function routeViewOf({ km, pointAt }, isMobile) {
  const { cameraRadius, scaleFactor } = getFlightScale(km)
  return southOf(pointAt(isMobile ? 0 : 0.5, new THREE.Vector3()), 10 * scaleFactor).multiplyScalar(cameraRadius)
}

/**
 * Where to look from to see a whole route in the room that the panels leave, in the middle of it if
 * possible: a balance between being close and seeing it from only a little to the south, with north up.
 *
 * @param {object} route - from layOut
 * @param {number} closest - distance from the centre of the globe
 * @param {number} fov - of the camera, in degrees
 * @param {{ width: number, height: number, top: number, bottom: number }} screen - in pixels
 */
export function overviewOf(route, closest, fov, { width, height, top, bottom }) {
  const FARTHEST = 7, SIDE = Math.min(70, width * 0.13), EDGE = 34      // room for the labels
  const places = Array.from({ length: 21 }, (_, i) => route.pointAt(i / 20, new THREE.Vector3()).multiplyScalar(2.01))
  const middle = places[0].clone().add(places[20]).lengthSq() > 0.5 ? places[0].clone().add(places[20]).normalize() : route.pointAt(0.5, new THREE.Vector3())
  const perPixel = 2 * Math.tan(fov / 2 * Math.PI / 180) / height
  const direction = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3()

  // How far outside its room the route reaches, in pixels, and how far from the middle of it
  const measure = (distance, degrees) => {
    southOf(middle, degrees, direction)
    right.crossVectors(up.set(0, 1, 0), direction).normalize()
    up.crossVectors(direction, right)
    let high = Infinity, low = -Infinity, wide = 0, hidden = 0
    for (const place of places) {
      const depth = distance - place.dot(direction)
      const y = height / 2 - place.dot(up) / depth / perPixel
      high = Math.min(high, y); low = Math.max(low, y)
      wide = Math.max(wide, Math.abs(place.dot(right) / depth / perPixel))
      hidden = Math.max(hidden, 0.12 - (distance * place.dot(direction) - 4.04) / 2.01 / Math.sqrt(distance * distance + 4.04 - 2 * distance * place.dot(direction)))
    }
    const outside = Math.max(0, top + EDGE - high) + Math.max(0, low - bottom + EDGE) + Math.max(0, wide - width / 2 + SIDE) + 2000 * Math.max(0, hidden)
    return { outside, aside: Math.abs((high + low) / 2 - (top + bottom) / 2) }
  }

  let best = null
  for (let distance = closest; distance <= FARTHEST; distance += 0.15) {
    for (let degrees = -20; degrees <= 45; degrees += 2.5) {
      const { outside, aside } = measure(distance, degrees)
      const cost = outside * 10 + aside * 0.25 + 1.5 * Math.abs(degrees - 10) + 30 * (distance - closest)
      if (!best || cost < best.cost) best = { cost, distance, degrees }
    }
  }
  return southOf(middle, best.degrees).multiplyScalar(best.distance)
}

