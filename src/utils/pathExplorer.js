import * as THREE from 'three'
import { RADIUS } from './flightScene.js'

// Exploring a path that has been flown: finds the place of the path nearest to the pointer and glides
// there, and says where on the screen it is. What to show for it is up to PathTip.jsx.

const POINTS = 320
const REACH = { mouse: 34, touch: 44 }      // pixels from the path where it begins
const STAYS = 1.7                           // and how much farther it stays
const MAGNET = 7                            // pixels from a sunset or sunrise that pull the place onto it
const GLIDE_MS = 60
const LIGHT = 62                            // pixels that the light on the path goes to each side
const LIGHT_MS = 130                        // how quickly it comes and goes

export function createPathExplorer() {
  const places = [], spots = Array.from({ length: POINTS + 1 }, () => ({ x: 0, y: 0, isSeen: false }))
  const view = new THREE.Matrix4(), lastView = new THREE.Matrix4(), at = new THREE.Vector3(), up = new THREE.Vector3(), heading = new THREE.Vector3()
  let route = null, pointer = null, reach = REACH.mouse, isOn = false, u = 0, size = '', lit = 0, length = 1

  const project = (place, camera, { width, height }, out) => {
    out.isSeen = at.copy(camera.position).sub(place).dot(place) > 0
    at.copy(place).applyMatrix4(view)
    out.x = (at.x + 1) / 2 * width
    out.y = (1 - at.y) / 2 * height
    return out
  }
  const placeOf = (share, out) => route.pointAt(share, out).multiplyScalar(RADIUS)

  const nearest = ({ x, y }) => {
    let least = Infinity, found = 0
    for (let i = 0; i < POINTS; i++) {
      const a = spots[i], b = spots[i + 1]
      if (!a.isSeen || !b.isSeen) continue
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      const distance = Math.hypot(a.x + dx * t - x, a.y + dy * t - y)
      if (distance < least) { least = distance; found = (i + t) / POINTS }
    }
    return { distance: least, u: found }
  }

  const spot = { x: 0, y: 0, isSeen: false }, side = new THREE.Vector3(), beside = { x: 0, y: 0, isSeen: false }

  return {
    get isOn() { return isOn },
    get pointer() { return pointer },

    /** The light on the path, for flight.light(): it comes up where the pointer is, and goes out where it was last. */
    get light() { return { u, lit, spread: Math.min(0.3, LIGHT / length) } },

    /** @param {{ x: number, y: number } | null} place - in CSS pixels; null when the pointer is elsewhere or turns the globe */
    point(place, kind = 'mouse') {
      pointer = place
      reach = REACH[kind]
      if (!place) isOn = false
    },

    /** Whether the pointer here would take the path. */
    isNear: (place, kind = 'mouse') => route !== null && nearest(place).distance < REACH[kind] * (isOn ? STAYS : 1),

    /**
     * @param {number} ms
     * @param {object | null} flown - the route on the globe, once it can be explored
     * @param {THREE.PerspectiveCamera} camera
     * @param {{ width: number, height: number }} screen
     * @returns {{ u: number, x: number, y: number, isRightAbove: boolean } | null}
     */
    update(ms, flown, camera, screen) {
      if (flown !== route) {
        route = flown
        isOn = false
        lit = 0
        places.length = 0
        if (route) for (let i = 0; i <= POINTS; i++) places.push(placeOf(i / POINTS, new THREE.Vector3()))
        lastView.identity()
      }
      if (!route) return null
      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      if (!view.equals(lastView) || size !== `${screen.width} ${screen.height}`) {
        lastView.copy(view)
        size = `${screen.width} ${screen.height}`
        places.forEach((place, i) => project(place, camera, screen, spots[i]))
        length = spots.slice(1).reduce((sum, { x, y }, i) => sum + Math.hypot(x - spots[i].x, y - spots[i].y), 0) || 1
      }
      lit += ((isOn && pointer ? 1 : 0) - lit) * (1 - Math.exp(-ms / LIGHT_MS))
      if (Math.abs(lit - (isOn ? 1 : 0)) < 0.003) lit = isOn ? 1 : 0
      if (!pointer) return null

      let { distance, u: wanted } = nearest(pointer)
      const wasOn = isOn
      isOn = distance < reach * (wasOn ? STAYS : 1)
      if (!isOn) return null
      const here = spots[Math.round(wanted * POINTS)]
      for (const change of route.changes) {
        const ring = spots[Math.round(change.u * POINTS)]
        if (ring.isSeen && Math.hypot(ring.x - here.x, ring.y - here.y) < MAGNET) wanted = change.u
      }
      u = wasOn || lit > 0.05 ? u + (wanted - u) * (1 - Math.exp(-ms / GLIDE_MS)) : wanted
      if (Math.abs(wanted - u) < 0.0002) u = wanted

      placeOf(u, side)
      project(side, camera, screen, spot)
      route.headingAt(u, heading)
      side.addScaledVector(heading.cross(up.copy(side).normalize()), 0.02)
      project(side, camera, screen, beside)
      return { u, x: spot.x, y: spot.y, isRightAbove: beside.y < spot.y }
    },

    /** Where a place is, for the hint. */
    spotOf: (share) => spots[Math.round(share * POINTS)],
  }
}

const GAP = 24                              // pixels from the pointer, or the path, to the tip
const FINGER = 56                           // the same above a finger, which would cover it
const EDGE = 12                             // from the edges of the screen

/** Where the tip goes: below the pointer and the path, above only where the screen ends. With a finger it is the other way round. */
export function createTipPlace() {
  let x = 0, y = 0, above = 0, isNew = true
  return {
    leave() { isNew = true },
    /**
     * @param {number} ms
     * @param {{ x: number, y: number, clear: { above: number, below: number } }} spot - on the path, and how far things stand out from it there
     * @param {{ x: number, y: number }} pointer
     * @param {{ width: number, height: number }} tip
     * @param {{ width: number, height: number, top: number }} screen - top is where the search panel ends
     * @param {'mouse' | 'touch'} [kind]
     */
    update(ms, spot, pointer, tip, { width, height, top }, kind = 'mouse') {
      const half = tip.width / 2, toX = Math.min(width - EDGE - half, Math.max(EDGE + half, pointer.x))
      const under = Math.max(pointer.y, spot.y + spot.clear.below) + GAP, over = Math.min(pointer.y, spot.y - spot.clear.above) - (kind === 'touch' ? FINGER : GAP)
      const fitsUnder = under + tip.height <= height - EDGE, fitsOver = over - tip.height >= top
      const isAbove = kind === 'touch' ? fitsOver || !fitsUnder : !fitsUnder && fitsOver
      const toY = isAbove ? Math.max(top + tip.height, over) : Math.min(height - EDGE - tip.height, under)
      const t = isNew ? 1 : 1 - Math.exp(-ms / 70), slowly = isNew ? 1 : 1 - Math.exp(-ms / 110)
      isNew = false
      x += (toX - x) * t
      above += ((isAbove ? 1 : 0) - above) * slowly
      y += (toY - y) * (Math.abs(above - (isAbove ? 1 : 0)) > 0.02 ? slowly : t)
      return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${(-100 * above).toFixed(1)}%)`
    },
  }
}
