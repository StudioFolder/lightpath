import * as THREE from 'three'
import { RADIUS, latLonOf, placesAlong, clamp01, ease } from '../../src/utils/flightScene.js'
import { ephemerisHours, evaluateElements, findActiveEclipse, findContacts, getLocalCircumstances } from '../../src/utils/eclipseUtils.js'

// What a flight's path tells of a solar eclipse, once the shadow itself has gone. The line has the light
// that was there, so it gets darker as the sun is covered, and is black with a pale edge in totality. Two
// hoops, like those of sunset and sunrise, stand where totality starts and ends. The partial phase can also
// be told by a row of suns, or by the shadow kept along the path.

const CRUISE_M = 11_000
const SAMPLES = 2400            // places where the contacts are looked for
const D2R = Math.PI / 180

/** Where the moon is on the sun's disc as seen from a window (up is up), and where the sun is. */
function lookAtSun(eclipse, { lat, lon }, ms, heading, point) {
  const el = evaluateElements(eclipse, ephemerisHours(eclipse, new Date(ms)))
  const c = getLocalCircumstances(eclipse, lat, lon, CRUISE_M, new Date(ms))
  const phi = lat * D2R, d = el.d * D2R, H = (el.mu + lon - 0.00417807 * eclipse.deltaT) * D2R
  // In the plane of the shadow, as in observerCoordinates: ξ to the east, η to the north
  const u1 = Math.atan(0.99664719 * Math.tan(phi)), h = CRUISE_M / 6378140
  const rs = 0.99664719 * Math.sin(u1) + h * Math.sin(phi), rc = Math.cos(u1) + h * Math.cos(phi)
  const east = el.x - rc * Math.sin(H), north = el.y - (rs * Math.cos(d) - rc * Math.cos(H) * Math.sin(d))
  // From celestial north to straight up. Facing the sun with north up, east is on the left
  const q = Math.atan2(Math.sin(H), Math.tan(phi) * Math.cos(d) - Math.sin(d) * Math.cos(H)), v = Math.atan2(east, north) - q
  const toSun = new THREE.Vector3(), up = point.clone()
  const altitude = Math.asin(Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(H)) / D2R
  // The sun's direction in the scene: above the place at latitude d, hour angle 0
  const sunLon = -(el.mu - 0.00417807 * eclipse.deltaT) * D2R
  toSun.set(Math.cos(d) * Math.cos(sunLon), Math.sin(d), -Math.cos(d) * Math.sin(sunLon))
  const right = heading.clone().cross(up)
  return {
    ...c, altitude, across: toSun.dot(right),
    bite: [-Math.sin(v), Math.cos(v)],
    k: (c.L1 - c.L2) / (c.L1 + c.L2), s: 2 * c.m / (c.L1 + c.L2),
  }
}

/** The eclipse along a route: null if the sun is never covered. */
export function seeEclipseAlong(route) {
  const eclipse = findActiveEclipse(new Date(route.leaves + route.lasts / 2)) ?? findActiveEclipse(new Date(route.leaves)) ?? findActiveEclipse(new Date(route.leaves + route.lasts))
  if (!eclipse) return null
  const contacts = findContacts(eclipse, placesAlong(route, SAMPLES).map(place => ({ ...place, heightM: CRUISE_M })))
  if (!contacts.maximum || contacts.maximum.obscuration < 0.01) return null
  const at = (date) => date && route.placeAt((date.getTime() - route.leaves) / route.lasts)
  const point = new THREE.Vector3(), heading = new THREE.Vector3()
  const lookAt = (u) => { route.pointAt(u, point); route.headingAt(u, heading); return lookAtSun(eclipse, latLonOf(point), route.leaves + route.shareAt(u) * route.lasts, heading, point) }
  return {
    eclipse, contacts, lookAt,
    isTotal: contacts.c2 !== null && contacts.c3 !== null,
    u: { c1: at(contacts.c1), c2: at(contacts.c2), c3: at(contacts.c3), c4: at(contacts.c4), maximum: at(contacts.maximum.time) },
    minutes: Object.fromEntries(['c1', 'c2', 'c3', 'c4'].map(name => [name, contacts[name] && (contacts[name].getTime() - route.leaves) / 60_000]).concat([['maximum', (contacts.maximum.time.getTime() - route.leaves) / 60_000]])),
  }
}

/** How light it looks with so much of the sun covered: the eye hardly notices the first half. */
export const lightLeft = (covered) => Math.cbrt(Math.max(0, 1 - covered))

const swap = (source, from, to) => {
  if (!source.includes(from)) throw new Error(`The line of flightScene.js has changed: ${from}`)
  return source.replace(from, to)
}

/** Teaches the flight's own line about the eclipse. In the app this goes into createLine of flightScene.js. */
function darkenLine(line, seen) {
  const along = line.geometry.attributes.along.array, covered = new Float32Array(along.length)
  for (let i = 0; i < along.length; i++) covered[i] = seen.lookAt(along[i]).obscuration
  line.geometry.setAttribute('covered', new THREE.BufferAttribute(covered, 1))
  const { material } = line
  material.uniforms.uTotal = { value: new THREE.Vector2(seen.u.c2 ?? 2, seen.u.c3 ?? 2) }
  material.vertexShader = swap(swap(material.vertexShader, 'attribute vec3 paper;', 'attribute vec3 paper; attribute float covered; varying float vCovered;'), 'vAlong = along;', 'vAlong = along; vCovered = covered;')
  let f = material.fragmentShader
  f = swap(f, 'varying float vAcross;', 'uniform vec2 uTotal; varying float vCovered; varying float vAcross;')
  f = swap(f, 'float thick = line(max(0.0024 * uSize, 1.5 * vFar)) * flown;', `
    float soft = fwidth(vAlong), total = smoothstep(-soft, soft, vAlong - uTotal.x) * smoothstep(-soft, soft, uTotal.y - vAlong);
    float left = pow(max(0.0, 1.0 - vCovered), 0.3333), half0 = max(0.0024 * uSize, 1.5 * vFar);
    float inner = total * line(half0 + 0.2 * vFar);
    float middle = clamp((vAlong - uTotal.x) / max(1e-5, uTotal.y - uTotal.x), 0.0, 1.0), corona = total * smoothstep(0.0, 0.5, middle) * smoothstep(0.0, 0.5, 1.0 - middle);
    // On paper the white line has a black core, as wide as the sun is covered: grey would be lost on the grey of the globe
    float ink0 = uPaper * line(mix(0.2 * vFar, 0.58 * half0, vCovered)) * smoothstep(0.02, 0.2, vCovered) * (1.0 - total);
    float thick = line(half0 + (1.1 * total + 0.8 * vCovered * uPaper * (1.0 - total)) * vFar) * flown;`)
  f = swap(f, 'behind = max(uTrail * exp(-(uHead - vAlong) * 16.0) * dim, near);', 'behind = max(uTrail * exp(-(uHead - vAlong) * 16.0) * dim, near) * left;')
  f = swap(f, 'vec3 light = uPaper > 0.5 ? vPaper : vLight;', 'vec3 light = uPaper > 0.5 ? vPaper : vLight * left;')
  f = swap(f, '* mix(1.0, 0.5, vDay) * start * flown * (1.0 - uPaper);', '* mix(1.0, 0.5, vDay) * left * start * flown * (1.0 - uPaper);\n    glow += vec3(0.86, 0.91, 1.0) * fall * fall * fall * 1.1 * corona * flown * (1.0 - uPaper);')
  f = swap(f, '    // On paper the line fades away from there', '    core = mix(mix(core, vec3(0.97), total), vec3(0.02), max(inner, ink0));\n    // On paper the line fades away from there')
  material.fragmentShader = f
  material.needsUpdate = true
}

// ---------- the row of suns ----------

const SUN = 4.6, BIG = 5.6      // pixels: the radius of a sun, and of the one in totality
const AWAY = 17                 // pixels from the path to the middle of a sun
const SPACE = 23                // pixels from one sun to the next, at least
const STEPS = [5, 10, 15, 20, 30, 60]      // minutes from one to the next

const PIXELS = `
  uniform vec2 uScreen; uniform float uUnit;
  vec2 toPixels(vec4 p) { return p.xy / p.w * uScreen / uUnit * 0.5; }
  // Which way is across the path, in the picture
  vec2 across(vec3 at, vec3 aside) {
    vec2 d = toPixels(projectionMatrix * viewMatrix * vec4(at + aside * 0.02, 1.0)) - toPixels(projectionMatrix * viewMatrix * vec4(at, 1.0));
    return length(d) > 1e-4 ? normalize(d) : vec2(0.0, -1.0);
  }
`
const SUNS_VERTEX = `
  ${PIXELS}
  attribute vec3 aAt; attribute vec3 aAside; attribute vec4 aSun; attribute float aAlong;      // aSun: the moon's place on the disc, its size, and 1 in totality
  varying vec2 vAt; varying vec4 vSun; varying float vAlong; varying float vSeen;
  void main() {
    vec4 p = projectionMatrix * viewMatrix * vec4(aAt, 1.0);
    vAt = position.xy * 18.0; vSun = aSun; vAlong = aAlong;
    vSeen = smoothstep(0.02, 0.2, dot(normalize(cameraPosition - aAt), normalize(aAt)));
    p.xy += (across(aAt, aAside) * ${AWAY.toFixed(1)} + vAt) / (uScreen / uUnit * 0.5) * p.w;
    gl_Position = p;
  }
`
const SUNS_FRAGMENT = `
  uniform float uUnit; uniform float uPaper; uniform float uProgress; uniform float uOpacity;
  varying vec2 vAt; varying vec4 vSun; varying float vAlong; varying float vSeen;
  void main() {
    float soft = 0.7 / uUnit, isTotal = vSun.w, r = mix(${SUN.toFixed(1)}, ${BIG.toFixed(1)}, isTotal);
    float fromSun = length(vAt), sun = 1.0 - smoothstep(-soft, soft, fromSun - r);
    float moon = 1.0 - smoothstep(-soft, soft, length(vAt - vSun.xy * r) - r * vSun.z);
    float lit = sun * (1.0 - moon), dark = sun * moon;
    vec4 screen = vec4(vec3(1.0, 0.95, 0.80) * lit, lit + 0.62 * dark);
    float corona = max(0.0, 1.0 - (fromSun - r) / 9.0);
    vec4 total = vec4(vec3(0.0), sun);
    float rim = (1.0 - smoothstep(0.5 - soft, 0.5 + soft, abs(fromSun - r - 0.3)));
    total = vec4(mix(total.rgb, vec3(1.0), rim), max(total.a, rim)) + vec4(vec3(0.86, 0.91, 1.0) * corona * corona * corona * 0.7, 0.0) * (1.0 - max(sun, rim));
    // On paper: ink on white, with an outline
    float edge = 1.0 - smoothstep(0.5 - soft, 0.5 + soft, abs(fromSun - r - 0.2));
    float ring = 1.0 - smoothstep(-soft, soft, fromSun - r - 2.0), ringEdge = 1.0 - smoothstep(0.5 - soft, 0.5 + soft, abs(fromSun - r - 2.0));
    vec4 paper = mix(vec4(vec3(lit), max(sun, edge)), vec4(vec3(ring * (1.0 - sun)), max(ring, ringEdge)), isTotal);
    paper.rgb *= 1.0 - mix(edge, ringEdge, isTotal);
    vec4 ink = mix(mix(screen, total, isTotal), paper, uPaper);
    float shown = uOpacity * vSeen * smoothstep(0.0, 1.0, (uProgress - vAlong) / max(1e-4, min(0.03, 1.0 - vAlong)));
    if (shown * ink.a + length(ink.rgb) < 0.004) discard;
    gl_FragColor = ink * shown;
  }
`
const PREMULTIPLIED = { transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }

/** On each side of the greatest eclipse, every so many minutes. */
function createSuns(route, seen, side, pixelsPerKm) {
  const total = route.lasts / 60_000, pace = route.km * pixelsPerKm / total      // pixels a minute
  const step = STEPS.find(minutes => minutes * pace >= SPACE) ?? STEPS.at(-1), middle = seen.minutes.maximum
  const at = [], aside = [], sun = [], along = [], p = new THREE.Vector3(), h = new THREE.Vector3()
  for (let n = Math.ceil(-middle / step); n * step + middle <= total; n++) {
    const u = route.placeAt((middle + n * step) / total), c = seen.lookAt(u)
    if (c.obscuration < 0.012 || (n !== 0 && c.phase === 'total')) continue
    route.pointAt(u, p); route.headingAt(u, h)
    const right = h.clone().cross(p).multiplyScalar(side)
    p.multiplyScalar(RADIUS)
    at.push(p.x, p.y, p.z); aside.push(right.x, right.y, right.z); along.push(u)
    sun.push(c.bite[0] * c.s, c.bite[1] * c.s, c.k, c.phase === 'total' ? 1 : 0)
  }
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3))
  geometry.setIndex([0, 1, 2, 1, 3, 2])
  for (const [name, values, size] of [['aAt', at, 3], ['aAside', aside, 3], ['aSun', sun, 4], ['aAlong', along, 1]]) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), size))
  geometry.instanceCount = along.length
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { uScreen: { value: new THREE.Vector2(1, 1) }, uUnit: { value: 1 }, uPaper: { value: 0 }, uProgress: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: SUNS_VERTEX, fragmentShader: SUNS_FRAGMENT, ...PREMULTIPLIED,
  }))
  mesh.renderOrder = 0.5
  mesh.userData.step = step
  return mesh
}

// ---------- the shadow along the path ----------

const WIDE = 12                 // pixels: how far it reaches to each side in totality
const SHADOW_VERTEX = `
  ${PIXELS}
  attribute vec3 heading; attribute float side; attribute float along; attribute float covered;
  varying float vAcross; varying float vAlong; varying float vReach; varying float vSeen;
  void main() {
    vec4 p = projectionMatrix * viewMatrix * vec4(position, 1.0);
    vReach = ${WIDE.toFixed(1)} * pow(covered, 1.5);
    vAcross = side * (vReach + 1.0); vAlong = along;
    vSeen = smoothstep(0.02, 0.2, dot(normalize(cameraPosition - position), normalize(position)));
    p.xy += across(position, normalize(cross(heading, normalize(position)))) * vAcross / (uScreen / uUnit * 0.5) * p.w;
    gl_Position = p;
  }
`
const SHADOW_FRAGMENT = `
  uniform float uUnit; uniform float uPaper; uniform float uProgress; uniform float uOpacity; uniform float uStrokes;
  varying float vAcross; varying float vAlong; varying float vReach; varying float vSeen;
  void main() {
    if (vAlong > uProgress) discard;
    float soft = 0.7 / uUnit, inside = 1.0 - smoothstep(-soft, soft, abs(vAcross) - vReach);
    // On paper, strokes across the path instead of a shade
    float along = vAlong * uStrokes, wide = fwidth(along), stroke = 1.0 - smoothstep(0.17 - wide * 0.5, 0.17 + wide * 0.5, abs(fract(along) - 0.5));
    gl_FragColor = vec4(vec3(0.0), inside * mix(0.58, 0.85 * stroke, uPaper) * smoothstep(0.3, 1.5, vReach) * uOpacity * vSeen);
  }
`
function createShadow(line, route, pixelsPerKm) {
  const { heading, side, along, covered, position } = line.geometry.attributes, geometry = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries({ heading, side, along, covered, position })) geometry.setAttribute(name, attribute)
  geometry.setIndex(line.geometry.index)
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { uScreen: { value: new THREE.Vector2(1, 1) }, uUnit: { value: 1 }, uPaper: { value: 0 }, uProgress: { value: 0 }, uOpacity: { value: 0 }, uStrokes: { value: Math.round(route.km * pixelsPerKm / 3) } },
    vertexShader: SHADOW_VERTEX, fragmentShader: SHADOW_FRAGMENT, ...PREMULTIPLIED,
  }))
  mesh.renderOrder = -0.4       // over the globe and its shadow, under the path
  return mesh
}

// ---------- hoops and words ----------

const inHours = (minutes) => `${Math.floor(Math.round(minutes) / 60)}h ${Math.round(minutes) % 60}m`

/** What is said of it: two short lines. */
export function sayEclipse({ isTotal, minutes, contacts }) {
  if (!isTotal) return [`Sun ${Math.round(contacts.maximum.obscuration * 100)}% covered`, `at ${inHours(minutes.maximum)}`]
  return [`Totality, ${Math.max(1, Math.round(minutes.c3 - minutes.c2))} min`, `${inHours(minutes.c2)} to ${inHours(minutes.c3)}`]
}

const LABEL = { width: 130, height: 34, detail: 5 }
function createWords([first, second], isPaper) {
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d'), ink = isPaper ? '0, 0, 0' : '255, 255, 255'
  canvas.width = LABEL.width * LABEL.detail; canvas.height = LABEL.height * LABEL.detail
  c.scale(LABEL.detail, LABEL.detail)
  c.textAlign = 'center'; c.textBaseline = 'middle'
  c.fillStyle = `rgba(${ink}, 0.95)`; c.font = '500 11px system-ui'; c.fillText(first, LABEL.width / 2, 10)
  c.fillStyle = `rgba(${ink}, 0.85)`; c.font = '10px system-ui'; c.fillText(second, LABEL.width / 2, 24)
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, opacity: 0 }))
  sprite.renderOrder = 4
  return sprite
}

/**
 * @param {object} flight - from createFlight, before it is first drawn
 * @param {object} seen - from seeEclipseAlong
 * @param {object} options
 * @param {number} options.pixelsPerKm - when the whole route is seen
 * @param {boolean} options.isPaper
 */
export function createEclipsePath(flight, seen, { pixelsPerKm, isPaper }) {
  const { route } = flight, group = new THREE.Group(), line = flight.group.children[0]
  darkenLine(line, seen)
  const side = Math.sign(seen.lookAt(seen.u.maximum).across) || 1      // where the sun is in the middle of it
  const suns = createSuns(route, seen, side, pixelsPerKm), shadow = createShadow(line, route, pixelsPerKm)
  group.add(shadow, suns)

  const _across = new THREE.Vector3(), _above = new THREE.Vector3(), _along = new THREE.Vector3(), _toEye = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3(), basis = new THREE.Matrix4()
  const hoops = (seen.isTotal ? [seen.u.c2, seen.u.c3] : []).map(u => {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(1, 0.2, 8, 28, Math.PI), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false }))
    route.pointAt(u, hoop.position).multiplyScalar(RADIUS)
    _above.copy(hoop.position).normalize(); route.headingAt(u, _along)
    hoop.quaternion.setFromRotationMatrix(basis.makeBasis(_across.crossVectors(_above, _along), _above, _along))
    hoop.renderOrder = 1
    hoop.userData.u = u
    group.add(hoop)
    return hoop
  })
  const isOverAt = seen.u.c3 ?? seen.u.maximum      // the words come once that is over
  const place = route.pointAt(seen.u.maximum, new THREE.Vector3()), aside = route.headingAt(seen.u.maximum, new THREE.Vector3()).cross(place).multiplyScalar(-side)
  place.multiplyScalar(RADIUS)
  let words = null
  const write = () => {
    words?.removeFromParent(); words?.material.map.dispose(); words?.material.dispose()
    words = createWords(sayEclipse(seen), isPaper)
    words.position.copy(place)
    group.add(words)
  }
  write()

  const marks = {
    group, seen, suns,
    style: 'suns',              // 'line', 'suns' or 'shadow'
    setPaper(paper) { isPaper = paper; for (const hoop of hoops) hoop.material.color.setHex(paper ? 0x1a1a1a : 0xffffff); write() },
    /** With what flight.show() is given. */
    show({ u, told, shown = 1, close = 0, pixel, eye }, screen, unit) {
      const above = (1 - ease(close * 2.2)) * shown
      const sizeOf = (position) => pixel * eye.position.distanceTo(position), inSight = (position) => ease(_toEye.copy(eye.position).sub(position).normalize().dot(position) / RADIUS / 0.12)
      for (const [mesh, style] of [[suns, 'suns'], [shadow, 'shadow']]) {
        const { uniforms } = mesh.material
        mesh.frustumCulled = false
        uniforms.uScreen.value.copy(screen); uniforms.uUnit.value = unit; uniforms.uPaper.value = isPaper ? 1 : 0
        uniforms.uProgress.value = told; uniforms.uOpacity.value = above
        mesh.visible = marks.style === style && told > 0 && above > 0
      }
      for (const hoop of hoops) {
        hoop.scale.setScalar(4.2 * sizeOf(hoop.position))
        hoop.material.opacity = above * clamp01((u - hoop.userData.u) / Math.min(0.01, 1 - hoop.userData.u)) * inSight(hoop.position)
        hoop.visible = hoop.material.opacity > 0
      }
      _right.set(1, 0, 0).applyQuaternion(eye.quaternion); _up.set(0, 1, 0).applyQuaternion(eye.quaternion)
      const x = aside.dot(_right), y = aside.dot(_up), length = Math.hypot(x, y) || 1, size = sizeOf(place)
      words.center.set(0.5 - 0.53 * x / length, 0.5 - 0.72 * y / length)
      words.scale.set(LABEL.width * size, LABEL.height * size, 1)
      words.material.opacity = above * clamp01((u - isOverAt) / Math.min(0.02, 1 - isOverAt)) * inSight(place)
      words.visible = words.material.opacity > 0
    },
    dispose() {
      group.removeFromParent()
      words.material.map.dispose(); words.material.dispose()
      for (const mesh of [suns, shadow, ...hoops]) { mesh.geometry.dispose(); mesh.material.dispose() }
    },
  }
  marks.setPaper(isPaper)
  return marks
}
