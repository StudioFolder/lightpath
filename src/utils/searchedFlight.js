import * as THREE from 'three'
import { PACE, createFlight, createStage, travelled, secondsAt, closeAt, during, ease, mix } from './flightScene.js'
import { getFlightScale, sizeOnScreen, slopeOf } from './geoUtils.js'
import { USUAL_FOV, viewOfRoute } from './globeCamera.js'

// The flight that was searched. It plays like the opening flights, on the same stage: the camera
// goes from the whole globe down to the plane, and comes back out when it lands, to show the moon
// and the aurora along the path. With Follow Plane off the camera stays above, and the globe turns
// along with the plane. The visitor can also turn the globe, move the slider, and play it again.
// Before Start, the estimated route is a flight that hasn't begun.

const MAX_STEP_MS = 100          // after a hiccup, carry on instead of jumping
const FADE_MS = 450              // from one flight to another
const DRAW = [0.1, 1.5]          // seconds: a route that wasn't on the globe draws itself
const TOO_FAR = 100              // degrees: when the departure is farther from what is in view, the globe turns there first
const REWIND_MS = 1400           // the colours go back before a flight plays again
const HANDS_OFF_MS = 2500        // after the visitor has turned the globe it stays so long, then it goes back to the plane
const RISE = 0.4, SETTLE = 0.55  // how quickly the camera leaves the plane, and goes back to it: about six times this, in seconds
const ALONG = 0.4                // the same, for how the globe turns along with the plane

/** A value that moves to another one with no jolt, wherever it is and however fast it is moving. */
function createGlide(value = 0) {
  let speed = 0, aim = value
  return {
    get value() { return value },
    get isMoving() { return speed !== 0 },
    set(now) { value = aim = now; speed = 0 },
    /** Adds to the value without a change of speed. */
    shift(by) { value += by; aim += by },
    to(wanted, seconds, ms) {
      // It follows something that itself moves there, so that it neither starts nor stops at once
      const w = 1 / seconds, t = ms / 1000, left = Math.exp(-w * t)
      aim = wanted + (aim - wanted) * left
      const away = value - aim, push = (speed + w * away) * t
      value = aim + (away + push) * left
      speed = (speed - w * push) * left
      if (Math.abs(value - wanted) < 0.0004 && Math.abs(speed) < 0.002) { value = aim = wanted; speed = 0 }
    },
  }
}

/**
 * @param {object} options
 * @param {THREE.Texture} options.planeTexture
 * @param {THREE.Texture} options.planePaperTexture
 * @param {THREE.Texture} options.glowTexture
 * @param {(thing: THREE.Texture | THREE.Object3D) => void} [options.warmUp] - see createFlight
 * @param {THREE.PerspectiveCamera} options.camera - the one that the visitor turns
 * @param {object} options.globeCamera - moves it, see globeCamera.js
 * @param {boolean} [options.isStill] - no motion: from above, the globe doesn't turn along with the plane
 */
export function createSearchedFlight({ planeTexture, planePaperTexture, glowTexture, warmUp, camera, globeCamera, isStill = false }) {
  const stage = createStage({ planeTexture, planePaperTexture, glowTexture })
  const { group } = stage
  group.name = 'searched-flight'

  let shown = null                 // { flight, isRoute, age, isDrawn, entering, looks }
  let left = null                  // one that was taken away while the camera was beside its plane: the camera rises from there first
  const leaving = []               // others, fading out
  let isPaper = false

  let seconds = 0                  // since the flight began
  let take = 0                     // how many times it has been played again
  const lag = createGlide()        // the globe is this many seconds away from there, after the slider has moved
  const follow = createGlide(1)    // 1 beside the plane, 0 above
  let rewound = Infinity           // ms since it was started again
  let progress = 0                 // the share of the time, as last told
  let isUp = false                 // the slider has been used, and the flight hasn't gone on since
  let hasTurnedToPath = false
  const along = createGlide()      // the share of the path that the globe is turned to, from above
  let handsOff = Infinity          // ms since the visitor has turned the globe
  let lastScreen = null
  let closeness = 0, presence = 0, isMoving = false, isRunning = false
  const lastPose = new Float64Array(9)

  const moment = () => seconds + lag.value
  const landing = () => shown.flight.route.script.flying[1]

  /** From above: the whole route, or as large and from as far, where the plane is. */
  const viewOfWhole = () => {
    const { route } = shown.flight, screen = `${lastScreen.width} ${lastScreen.height}`
    if (shown.wholeOn !== screen) Object.assign(shown, { wholeOn: screen, whole: viewOfRoute(route, lastScreen) })
    return shown.whole
  }
  const viewOfPlane = (u) => {
    const { distance, fov } = viewOfWhole()
    return viewOfRoute(shown.flight.route, lastScreen, { at: u, fov, largest: sizeOnScreen(distance, fov) })
  }

  const takeAway = () => {
    if (globeCamera.isRiding) globeCamera.letGo()
    if (!shown) return
    const old = { ...shown, opacity: shown.entering }
    if (closeness > 0 && !shown.isRoute) {
      if (left) leaving.push(left)
      left = { ...old, seconds: moment(), isRunning }
    } else leaving.push(old)
    shown = null
  }

  const isFar = (route) => camera.position.angleTo(route.pointAt(0, new THREE.Vector3())) * 180 / Math.PI > TOO_FAR

  const enter = (route, { isRoute, moon, eclipse, view, viewportScale }) => {
    takeAway()
    const before = left ?? leaving.at(-1)
    const { scaleFactor, cameraRadius } = getFlightScale(route.km)
    // As thick on every screen, but on phones, where the globe is smaller, in proportion to it: or the moon's
    // line and the aurora's strokes would be large, and far from the path
    const asThick = (view.distance - 2) * slopeOf(view.fov) / (cameraRadius - 2) / slopeOf(USUAL_FOV)
    const smaller = sizeOnScreen(view.distance, view.fov) / sizeOnScreen(cameraRadius, USUAL_FOV)
    const flight = createFlight(route, {
      isPaper, warmUp, moon, eclipse,
      scale: scaleFactor * viewportScale * asThick * smaller,
      after: before?.flight,
    })
    group.add(flight.group)
    // A route that wasn't there draws itself; between the same two airports it changes in place
    const isSamePair = !!before && ['from', 'to'].every(end => before.flight.route[end].code === route[end].code)
    shown = { flight, isRoute, age: 0, isDrawn: isSamePair, entering: isSamePair ? 0 : 1 }
    seconds = 0; take = 0; progress = 0; rewound = Infinity; isUp = false; hasTurnedToPath = false
    lag.set(0)
    if (!left) follow.set(1)
  }

  const setPose = () => {
    const { position, quaternion, fov, centreY } = stage.pose
    const pose = [position.x, position.y, position.z, quaternion.x, quaternion.y, quaternion.z, quaternion.w, fov, centreY]
    if (closeness > 0 && pose.some((value, i) => Math.abs(value - lastPose[i]) > 1e-6)) isMoving = true
    lastPose.set(pose)
  }

  const searched = {
    group,
    pose: stage.pose,
    /** Whether the globe is seen as the visitor turned it. */
    get isOver() { return closeness === 0 },
    get closeness() { return closeness },
    /** 0 to 1: how dark the sky is, while the plane is in the air. */
    get darkness() {
      if (!searched.flight || left) return 0
      const { flying: [takeOff], pullOut } = shown.flight.route.script
      return stage.night * during(moment(), [takeOff - 1, takeOff + 2]) * (1 - during(moment(), pullOut))
    },
    /** 0 to 1: how much there is of what belongs to this flight only, like its moon. */
    get presence() { return presence },
    /** Whether the plane has landed, and the path tells the rest. */
    get isTold() { return searched.flight !== null && moment() >= landing() },
    get isMoving() { return isMoving },
    /** Whether there is a flight or an estimated route. */
    get isShown() { return shown !== null },
    get route() { return shown?.flight.route ?? null },
    /** The flight itself, once it has begun. */
    get flight() { return shown && !shown.isRoute ? shown.flight : null },
    /** The moment to light the globe for (ms), and what it belongs to: when that changes, the light moves there. */
    get time() {
      const { route } = shown.flight
      return route.leaves + (shown.isRoute ? 0 : travelled(moment(), route.script.flying)) * route.lasts
    },
    get timeOf() { return `${shown.flight.route.leaves} ${take}` },

    /** The estimated route, before Start. The options are those of begin(). */
    look(route, options) { enter(route, { isRoute: true, ...options }) },

    /**
     * A flight, from its beginning.
     * @param {object} route - from layOut
     * @param {object} options - moon and eclipse, see createFlight, viewportScale, and:
     * @param {object} options.view - of the whole route, from viewOfRoute
     * @param {boolean} options.isFollowing - down to the plane at once, from wherever the globe is seen; otherwise first to that view
     */
    begin(route, { isFollowing, ...options }) {
      if (globeCamera.isRiding) globeCamera.letGo()
      if (!isFollowing || isFar(route)) globeCamera.goTo(options.view)
      enter(route, { isRoute: false, ...options })
    },

    clear: takeAway,

    setAurora(samples) { searched.flight?.setAurora(samples) },

    /**
     * The visitor turns the globe: up from the plane, to above where it is.
     * @returns {boolean} whether the camera was following the plane, and leaves it now
     */
    leavePlane() {
      if (!searched.flight || left || follow.value === 0 || moment() >= landing()) return false
      if (closeness > 0.9999) globeCamera.goTo(viewOfPlane(shown.flight.route.placeAt(travelled(moment(), shown.flight.route.script.flying))), 0)
      return true
    },

    /** For the share card: the whole flight, told to the end, seen by another camera. The next update puts it back. */
    showWhole(eye, pixel, layers) {
      stage.hide()
      leaving.forEach(({ flight }) => { flight.group.visible = false })
      searched.flight?.show({ u: 1, told: 1, pixel, eye, layers })
    },

    /**
     * @param {number} ms - since the last update
     * @param {object} now
     * @param {number} now.progress - where the flight should be, as a share of its time. If it isn't what the last update gave back, the slider has moved
     * @param {boolean} now.isPlaying
     * @param {boolean} now.isWaiting - holds the flight, while the rest of the globe loads
     * @param {boolean} now.isFollowing - Follow Plane is on: from behind it, otherwise from above
     * @param {boolean} [now.isTurning] - the visitor is turning the globe
     * @param {boolean} now.isScrubbing - the slider is being held
     * @param {{ width: number, height: number, top: number, bottom: number }} now.screen - in pixels; top and bottom are where the
     *   panels leave room
     * @param {{ moon: number, aurora: number, plane: number }} now.layers - 0 when switched off, 1 when on
     * @returns {number} the share of the flight's time that has gone
     */
    update(ms, { progress: wanted, isPlaying, isWaiting, isFollowing, isTurning = false, isScrubbing, screen, layers }) {
      ms = Math.min(ms, MAX_STEP_MS)
      screen = lastScreen = { ...screen, rest: 0.5 }
      isMoving = leaving.length > 0 || left !== null
      const isWide = screen.width >= screen.height
      const fromAbove = { eye: camera, pixel: 2 * slopeOf(camera.fov) / screen.height, close: 0, isWide }
      let view = fromAbove

      // Up from the plane of the flight that was taken away
      if (left) {
        left.opacity = Math.max(0, left.opacity - ms / FADE_MS)
        follow.to(0, RISE, ms)
        if (left.isRunning) left.seconds += ms / 1000 * PACE      // it flies on, or the camera would stop at once
        closeness = stage.show(left.flight, left.seconds, { ...left.looks, above: camera, screen, layers, ms, follow: follow.value, shown: left.opacity })
        view = { eye: stage.pose, pixel: 2 * slopeOf(stage.pose.fov) / screen.height, close: closeness, isWide }
        if (follow.value === 0) {
          closeness = 0
          left.flight.dispose()
          left = null
          follow.set(1)
        }
        setPose()
      }

      for (let i = leaving.length - 1; i >= 0; i--) {
        const old = leaving[i]
        old.opacity -= ms / FADE_MS
        if (old.opacity <= 0) { old.flight.dispose(); leaving.splice(i, 1); continue }
        old.flight.group.visible = true
        old.flight.show({ u: 0, told: 0, ...old.looks, ...view, layers, ms, entering: 1, shown: old.opacity })
      }

      const isFlight = searched.flight !== null
      presence += ((isFlight ? 1 : 0) - presence) * (1 - Math.exp(-ms / 500))
      if (Math.abs((isFlight ? 1 : 0) - presence) < 0.004) presence = isFlight ? 1 : 0
      else isMoving = true

      if (!shown) {
        if (!left) { closeness = 0; stage.hide() }
        return wanted
      }

      const { flight } = shown, { route } = flight, { script } = route, [, landed] = script.flying
      shown.age += ms / 1000
      shown.entering = Math.min(1, shown.entering + ms / FADE_MS)
      const drawn = shown.isDrawn ? 1 : during(shown.age, DRAW)
      const arrived = shown.isDrawn ? [1, 1] : [during(shown.age, [0, 0.8]), during(shown.age, [DRAW[1] - 0.3, DRAW[1] + 0.5])]
      if (shown.entering < 1 || drawn < 1 || arrived[1] < 1) isMoving = true
      shown.looks = { drawn, arrived }

      if (!isFlight || left) {
        flight.show({ u: 0, told: 0, drawn, arrived, entering: shown.entering, ...view, layers, ms })
        if (!left) { closeness = 0; stage.hide() }
        return wanted
      }

      // The clock
      const turnToPath = (lasts) => {
        hasTurnedToPath = true
        globeCamera.goTo(viewOfWhole(), closeness > 0.9999 ? 0 : lasts)
      }
      if (wanted !== progress) {
        const before = moment()
        if (wanted === 0 && progress === 1) {      // again, from the beginning
          seconds = 0
          take++
          lag.set(0)
          rewound = 0
          if (isFollowing && isFar(route)) turnToPath(1500)
          hasTurnedToPath = false
        } else {
          seconds = wanted === 0 ? 0 : wanted === 1 ? Math.max(landed, seconds) : secondsAt(wanted, script.flying)
          lag.shift(before - moment())
        }
      }
      if (isScrubbing) isUp = true
      else if (isPlaying) isUp = false
      if (seconds === 0 && globeCamera.isMoving) isWaiting = true      // first the globe gets to where the flight starts from
      isRunning = !isWaiting && !isScrubbing && (isPlaying || progress === 1) && seconds < script.still      // after the landing it goes on by itself
      if (isRunning) seconds = Math.min(script.still, seconds + ms / 1000 * PACE)
      progress = travelled(seconds, script.flying)
      lag.to(0, 0.08 + 0.2 * closeness, ms)
      rewound += ms
      const now = moment()

      // Above or beside the plane. At the two ends it makes no difference, so there the change is free
      const wantsPlane = isFollowing && !isUp ? 1 : 0
      if (closeAt(now, script) < 0.0001 && !lag.isMoving) follow.set(wantsPlane)
      else follow.to(wantsPlane, wantsPlane ? SETTLE : RISE, ms)

      // Seen from above, the globe turns along with the plane, unless the visitor has just turned it or the flight is paused
      const u = route.placeAt(travelled(now, script.flying))
      handsOff = isTurning ? 0 : handsOff + ms
      const isAlong = !isFollowing && !isStill && handsOff > HANDS_OFF_MS && (isRunning || isScrubbing)

      // On the way out, it turns to where the whole path is in view. From beside the plane also when the slider is used
      if (now < script.pullOut[0] && !(isUp && isFollowing)) hasTurnedToPath = false
      if (!hasTurnedToPath && (isUp && isFollowing ? closeness > 0.05 : now >= script.pullOut[0] && (follow.value > 0.5 || isAlong))) {
        turnToPath(isUp ? 1200 : Math.max(1200, (script.pullOut[1] - now) / PACE * 1000))
      }

      if (globeCamera.isRiding && closeness === 1 && wantsPlane) globeCamera.letGo()      // out of sight
      if (globeCamera.isRiding || isAlong && !hasTurnedToPath) {
        if (globeCamera.isRiding) along.to(u, ALONG, ms)
        else along.set(u)
        globeCamera.ride(viewOfPlane(along.value), closeness > 0.9999 ? 0 : 1500)
      }

      const again = 1 - ease(rewound / REWIND_MS)
      // Seen from above, the path tells as the plane goes; seen from beside it, all at once at the end
      const told = Math.max(again, mix(u, during(now, script.tell), follow.value))
      closeness = stage.show(flight, now, {
        drawn, arrived, entering: shown.entering, above: camera, layers, ms, told,
        screen,
        follow: follow.value,
        hasPlane: layers.plane > 0,
        path: again,
      })
      if (follow.value === 0) closeness = 0
      shown.looks = { drawn, arrived, told, u: Math.max(u, again) }

      setPose()
      if (isRunning || lag.isMoving || follow.isMoving || along.isMoving || again > 0) isMoving = true
      return progress
    },

    setPaper(paper) {
      if (paper === isPaper) return
      isPaper = paper
      stage.setPaper(paper)
      for (const item of [shown, left, ...leaving]) item?.flight.setPaper(paper)
    },

    dispose() {
      for (const item of [shown, left, ...leaving]) item?.flight.dispose()
      stage.dispose()
    },
  }
  return searched
}
