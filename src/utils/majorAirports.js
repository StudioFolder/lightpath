import * as THREE from 'three'
import { latLonToVector3 } from './geoUtils.js'
import { createLabel, LABEL } from './sceneUtils.js'

// The airports with the most departures (public/major-airports.json): a larger dot with a soft glow, over the dot that
// every airport has. Pointing at one shows its name, and a click searches it. On a touch screen a tap shows
// the name, and a second one searches it. What is searched, and where it goes in the panel, is up to App.jsx.

// ---------- how they look, in CSS pixels ----------

const DOT = 1                   // the radius of the dot, just larger than the others: they come out at about 0.75
const GLOW = 6                  // and of its glow
const PHONE = 0.6               // a phone's globe is half as large, and so are they
const GLOW_STRENGTH = 0.22
const POINTED_AT = 1.9          // how much stronger the glow is then
const FADE_MS = 130
const LAYER_FADE_MS = 400       // as the other layers

// ---------- how near is near enough ----------

const REACH = { mouse: 10, touch: 24 }
const STAYS = 1.6               // a name stays until it is this much further away than the reach
const REST_MS = 50              // the pointer must stay this long, so that no names flash by on the way to somewhere else
// Where several are near, the busier one is a little nearer than it looks: a pixel for every 16 times as far up the list
const penaltyOf = (rank) => Math.log2(1 + rank) / 4

const VERTEX = `
  uniform float uPixel; uniform float uSize; uniform vec3 uPointed;
  varying float vSeen; varying float vFacing; varying float vPointed;
  void main() {
    vec3 place = (modelMatrix * vec4(position, 1.0)).xyz;
    vFacing = dot(normalize(cameraPosition - place), normalize(place));      // less than 0 behind the globe
    vSeen = smoothstep(0.0, 0.05, vFacing);
    vPointed = distance(position, uPointed) < 0.0001 ? 1.0 : 0.0;
    gl_Position = vSeen > 0.0 ? projectionMatrix * viewMatrix * vec4(place, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 2.0 * ${GLOW}.0 * uSize * uPixel;
  }
`
const FRAGMENT = `
  uniform float uPixel; uniform float uSize; uniform float uOpacity; uniform float uPaper;
  varying float vSeen; varying float vFacing; varying float vPointed;
  void main() {
    float away = length(gl_PointCoord - 0.5) * 2.0 * ${GLOW}.0, edge = 0.6 / (uSize * uPixel);
    float radius = ${DOT.toFixed(2)} * mix(1.0, 1.1, uPaper), dot = 1.0 - smoothstep(radius - edge, radius + edge, away);      // in Paper Mode the others are larger too
    float fall = max(0.0, 1.0 - away / ${GLOW}.0);
    float glow = ${GLOW_STRENGTH} * fall * fall * mix(1.0, ${POINTED_AT}, vPointed) * smoothstep(0.0, 0.4, vFacing) * (1.0 - uPaper);
    gl_FragColor = vec4(vec3(1.0 - uPaper), max(0.95 * dot, glow) * vSeen * uOpacity);
  }
`

/** The town alone, for the label: some have their district or a second town after it, as in "Wuhan (Huangpi)" and "Raleigh/Durham". */
const townOf = (city) => city.split(/\s*[(/,]/)[0]

const towards = (from, to, ms, lasts) => from < to ? Math.min(to, from + ms / lasts) : Math.max(to, from - ms / lasts)

/**
 * @param {Array<{ code: string, city: string, lat: number, lon: number }>} airports - the busiest first
 * @param {object} options
 * @param {boolean} options.isPhone
 */
export function createMajorAirports(airports, { isPhone }) {
  const group = new THREE.Group()
  group.name = 'majorAirports'
  const places = airports.map(({ lat, lon }) => latLonToVector3(lat, lon, 2.005))

  const size = isPhone ? PHONE : 1
  const uniforms = {
    uPixel: { value: 1 }, uSize: { value: size }, uPointed: { value: new THREE.Vector3() },
    uOpacity: { value: 0 }, uPaper: { value: 0 },
  }
  const dots = new THREE.Points(
    new THREE.BufferGeometry().setFromPoints(places),
    // Without depth: a glow lies flat on the screen, so the globe would cut through those near its edge
    new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthTest: false, depthWrite: false }),
  )
  dots.frustumCulled = false
  dots.renderOrder = -0.25      // under the small dots, the lines and the flights
  group.add(dots)

  // Where they are in the picture, as it was last drawn: beside the plane that isn't where App's camera is
  const view = new THREE.Matrix4(), eye = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
  let isDrawn = false      // from here on they can be pointed at
  dots.onBeforeRender = (renderer, scene, camera) => {
    uniforms.uPixel.value = renderer.getPixelRatio()
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    eye.setFromMatrixPosition(camera.matrixWorld)
    up.setFromMatrixColumn(camera.matrixWorld, 1)
    isDrawn = true
  }

  const at = new THREE.Vector3(), toEye = new THREE.Vector3()
  let screen = { width: 1, height: 1, top: 0 }
  /** In CSS pixels from the top left, or null behind the globe. */
  const onScreen = (place) => {
    if (toEye.copy(eye).sub(place).normalize().dot(place) / 2 < 0.05) return null
    at.copy(place).applyMatrix4(view)
    return { x: (at.x + 1) / 2 * screen.width, y: (1 - at.y) / 2 * screen.height }
  }
  const distanceTo = (i, { x, y }) => {
    const point = onScreen(places[i])
    return point ? Math.hypot(point.x - x, point.y - y) : Infinity
  }
  const nearest = (pointer, reach) => {
    let found = null, least = Infinity
    places.forEach((_, i) => {
      const distance = distanceTo(i, pointer)
      if (distance > reach || distance + penaltyOf(i) >= least) return
      least = distance + penaltyOf(i)
      found = i
    })
    return found
  }

  // ---------- the labels: of the airport pointed at, and of the first one that was chosen ----------

  const labels = new Map()      // by what is on them. They fade out on their own once nobody wants them
  const keepLabel = ({ text, icon, place }) => {
    const key = `${icon} ${text}`
    if (!labels.has(key)) {
      const label = { mesh: null, opacity: 0, away: new THREE.Vector3(0, 1, 0), place }
      labels.set(key, label)
      createLabel({ text, icon, at: place, away: label.away }).then(mesh => {
        if (labels.get(key) !== label) return discard(mesh)
        label.mesh = mesh
        mesh.visible = false
        group.add(mesh)
      })
    }
    labels.get(key).isWanted = true
    return labels.get(key)
  }
  const discard = (mesh) => {
    mesh?.removeFromParent()
    mesh?.material.dispose()
  }
  const updateLabels = (ms) => {
    for (const [key, label] of labels) {
      const { mesh, isWanted } = label
      label.isWanted = false
      if (mesh) {
        label.opacity = towards(label.opacity, isWanted ? 1 : 0, ms, FADE_MS)
        mesh.material.opacity = label.opacity * uniforms.uOpacity.value
        mesh.visible = mesh.material.opacity > 0
        // Above its dot, clear of the mouse, or below where the search panel is in the way
        const point = onScreen(label.place)
        label.away.copy(up)
        if (point && point.y - LABEL.gap - LABEL.height < screen.top + 4) label.away.negate()
      }
      if (!isWanted && label.opacity === 0) {
        labels.delete(key)
        discard(mesh)
      }
    }
  }

  // ---------- what is pointed at ----------

  let pointer = null, hasMoved = false
  let pointed = null, pointedFor = 0
  let tapped = null
  let isShown = true
  let search = { chosen: null, next: null, code: null }

  const isReady = () => isShown && isDrawn
  const isInReach = (i, reach) => distanceTo(i, pointer) <= reach * STAYS
  /** A label can be tapped as well as its dot. */
  const isOnLabel = (i, { x, y }) => {
    const label = [...labels.values()].find(({ place, mesh }) => place === places[i] && mesh), point = onScreen(places[i])
    if (!label || !point) return false
    const middle = point.y + (label.away.dot(up) > 0 ? -1 : 1) * (LABEL.gap + LABEL.height / 2)
    return Math.abs(x - point.x) < label.mesh.userData.width / 2 + 8 && Math.abs(y - middle) < LABEL.height / 2 + 10
  }

  // For the share card: as much larger as it is, and without the labels of this layer. Null puts the dots back
  group.userData.showForCard = (scale) => {
    uniforms.uSize.value = size * (scale ?? 1)
    for (const { mesh } of labels.values()) if (mesh) mesh.visible = false
  }

  return {
    group,
    /** The code of the airport under the mouse, or null. */
    get pointed() { return pointed === null ? null : airports[pointed].code },
    /** Whether a click would choose it. */
    get canChoose() { return pointed !== null && search.next !== null && airports[pointed].code !== search.code },

    /** Where the mouse is, in CSS pixels, or null when it isn't on the globe or is turning it. */
    point(place) {
      pointer = place
      hasMoved = true
      tapped = null
      if (!place) pointed = null
    },

    /** A tap. Returns the code of the airport if its name was there already, or else it shows the nearest one's. */
    tap(place) {
      if (!isReady()) return null
      if (tapped !== null && (isOnLabel(tapped, place) || nearest(place, REACH.touch) === tapped)) {
        const { code } = airports[tapped]
        tapped = null
        return code
      }
      tapped = nearest(place, REACH.touch)
      return null
    },

    /**
     * What is in the search panel.
     * @param {object} search
     * @param {{ code: string, lat: number, lon: number } | null} search.chosen - the one airport that is in, while the other is missing
     * @param {'departure' | 'arrival' | null} search.next - what a click chooses: it is the icon on the label
     */
    setSearch({ chosen, next }) {
      search = {
        next, code: chosen?.code ?? null,
        chosen: chosen && { text: chosen.code, icon: next === 'arrival' ? 'departure' : 'arrival', place: latLonToVector3(chosen.lat, chosen.lon, 2.005) },
      }
    },

    /** Switches the layer on or off. */
    setShown(value) {
      isShown = value
      if (!value) pointed = tapped = null
    },

    setPaper(value) { uniforms.uPaper.value = value },

    /**
     * @param {number} ms - since the last frame
     * @param {{ width: number, height: number, top: number }} picture - top: how far down the search panel reaches, in CSS pixels
     * @param {{ from: object, to: object } | null} route - on the globe, with labels of its own
     */
    update(ms, picture, route) {
      screen = picture
      uniforms.uOpacity.value = towards(uniforms.uOpacity.value, isShown ? 1 : 0, ms, LAYER_FADE_MS)
      group.visible = uniforms.uOpacity.value > 0

      // The globe may turn, or the plane fly on, under a mouse that lies still: then no other name comes up
      const before = pointed
      if (!pointer || !isReady()) pointed = null
      else if (hasMoved) pointed = nearest(pointer, REACH.mouse) ?? (pointed !== null && isInReach(pointed, REACH.mouse) ? pointed : null)
      else if (pointed !== null && !isInReach(pointed, REACH.mouse)) pointed = null
      hasMoved = false
      pointedFor = pointed === before ? pointedFor + ms : 0

      const named = tapped ?? (pointedFor >= REST_MS ? pointed : null), lit = tapped ?? pointed
      if (lit !== null) uniforms.uPointed.value.copy(places[lit])
      else uniforms.uPointed.value.set(0, 0, 0)

      if (search.chosen && !route) keepLabel(search.chosen)
      if (named !== null) {
        const { code, city } = airports[named]
        const hasLabel = route ? code === route.from.code || code === route.to.code : code === search.code
        if (!hasLabel) keepLabel({ text: `${townOf(city)} · ${code}`, icon: search.next, place: places[named] })
      }
      updateLabels(ms)
    },

    dispose() {
      for (const { mesh } of labels.values()) discard(mesh)
      labels.clear()
      group.removeFromParent()
      dots.geometry.dispose()
      dots.material.dispose()
    },
  }
}
