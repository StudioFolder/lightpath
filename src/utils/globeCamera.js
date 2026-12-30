import * as THREE from 'three'
import { getFlightScale, latLonToVector3, sizeOnScreen, distanceFor, fovFor, slopeOf, halfOnScreen } from './geoUtils.js'
import { ease, mix } from './flightScene.js'

export const USUAL_FOV = 75
const ROOM = 0.2                 // how much the controls may change the distance once it is set
const FASTEST = 60               // degrees a second
const NORTH = new THREE.Vector3(0, 1, 0)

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

/**
 * A whole route: always level, a little above the middle of the screen, with the globe as large as
 * for any other route of that length. On a very long one the camera is farther away and sees less
 * wide, so that both ends are on this side of the globe while it stays as large. Only where the
 * screen is too narrow for the route the globe gets smaller, never smaller than in the opening flights.
 *
 * @param {object} route - from layOut
 * @param {{ width: number, height: number }} screen - in pixels
 * @param {number} [at] - the place to look at, as a share of the path, instead of the middle of the route
 */
export function viewOfRoute({ km, pointAt, level }, { width, height }, at) {
  const HIGH = 0.13, MARGIN = Math.min(80, width * 0.14), RIM = 8      // of the height above the middle; pixels at the sides, for the labels; degrees from the edge of the globe
  const places = Array.from({ length: 17 }, (_, i) => pointAt(i / 16, new THREE.Vector3()))
  const middle = places[0].clone().add(places.at(-1))
  if (at !== undefined || middle.lengthSq() < 0.1) pointAt(at ?? 0.5, middle)
  middle.normalize()

  const largest = sizeOnScreen(getFlightScale(km).cameraRadius, USUAL_FOV), smallest = Math.min(largest, halfOnScreen(width, height) / (height / 2))
  const eye = new THREE.Vector3(), right = new THREE.Vector3()
  for (let size = largest; ; size = Math.max(smallest, size - 0.02)) {
    let distance = distanceFor(size, USUAL_FOV), fov = USUAL_FOV, low = 0
    for (let i = 0; i < 6; i++) {
      low = Math.asin(Math.min(0.9, 2 * HIGH * slopeOf(fov) * (distance - 2 * Math.cos(low)) / 2))
      eye.copy(middle).multiplyScalar(Math.cos(low)).addScaledVector(level, -Math.sin(low)).normalize()
      if (at !== undefined) continue
      const farthest = Math.max(...places.map(place => place.angleTo(eye))) + RIM * Math.PI / 180
      distance = Math.max(distance, 2 / Math.cos(Math.min(80 * Math.PI / 180, farthest)))
      fov = fovFor(size, distance)
    }
    right.crossVectors(level, eye).normalize()
    const widest = Math.max(...places.map(place => Math.abs(place.dot(right)) * 2 / (distance - 2 * place.dot(eye)))) / slopeOf(fov) * height / 2
    if (at !== undefined || size === smallest || widest < width / 2 - MARGIN) return viewFrom(eye, { up: level, distance, fov })
  }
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
  const viewIn = ({ start, before, to, since, lasts }) => {
    const from = before ? viewIn(before) : start, share = ease(since / lasts)
    const fov = mix(from.fov, to.fov, share), size = Math.exp(mix(Math.log(sizeOnScreen(from.distance, from.fov)), Math.log(sizeOnScreen(to.distance, to.fov)), share))
    return { quaternion: from.quaternion.clone().slerp(to.quaternion, share), up: from.up.clone().lerp(to.up, share), distance: distanceFor(size, fov), fov }
  }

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

  return {
    get isMoving() { return move !== null },

    /**
     * @param {object} view
     * @param {number} [ms] - 0 to be there at once. Far away it takes longer
     * @returns {number} how long it takes
     */
    goTo(view, ms = 1500) {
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
      put(viewIn(move))
      if (move.since < move.lasts) return
      allow(move.to.distance)
      move = null
    },
  }
}
