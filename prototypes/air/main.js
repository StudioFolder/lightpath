import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createAir as createAirNow } from '../../src/utils/air.js'
import { addRelief, HEIGHT_OF } from '../../src/utils/relief.js'
import { latLonToVector3, distanceKm, estimateFlightHours, slopeOf } from '../../src/utils/geoUtils.js'
import { lightColour, skyDarkness } from '../../src/utils/lightColours.js'
import { getSubsolarPoint, getSunAngle } from '../../src/utils/solarUtils.js'
import { createAir as createScattered } from './air.js'
import { createAir as createColours } from './colours.js'
import earthURL from '../../public/earth-texture.webp'
import oceanURL from '../../public/ocean-mask.webp'
import bumpURL from '../../public/earth-relief-mobile.avif'
import planeURL from '../../public/plane-icon.svg'
import GRATICULE from '../../public/graticule-10.geojson'

const $ = (id) => document.getElementById(id)
const DAY = 86_400_000, HOUR = 3_600_000, JANUARY = Date.UTC(2026, 0, 1), D2R = Math.PI / 180
const DAY_SKY = new THREE.Color('#2a2d31'), NIGHT_SKY = new THREE.Color('#0d0f14')      // as in App.jsx
const FLIGHTS = {
  atlantic: { from: { lat: 45.63, lon: 8.72 }, to: { lat: 40.64, lon: -73.78 } },          // Milan to New York
  polar: { from: { lat: 49.19, lon: -123.18 }, to: { lat: 50.04, lon: 8.56 } },            // Vancouver to Frankfurt
  tropics: { from: { lat: 1.36, lon: 103.99 }, to: { lat: 19.09, lon: 72.87 } },           // Singapore to Mumbai
  south: { from: { lat: -33.94, lon: 151.18 }, to: { lat: -33.39, lon: -70.79 } },         // Sydney to Santiago
}

// ---------------------------------------------------------------- scene, as in App.jsx
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
const scene = new THREE.Scene()
scene.background = DAY_SKY.clone()
const camera = new THREE.PerspectiveCamera(75, 1, 0.01, 1000)
const controls = new OrbitControls(camera, renderer.domElement)
Object.assign(controls, { enableDamping: true, dampingFactor: 0.05, rotateSpeed: 0.4, enablePan: false })

const load = (url, format) => new Promise((resolve, reject) => {
  const texture = new THREE.TextureLoader().load(url, () => resolve(texture), undefined, reject)
  if (format) texture.format = format
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
})
const [earth, ocean, bump, planeTexture] = await Promise.all([load(earthURL, THREE.RedFormat), load(oceanURL, THREE.RedFormat), load(bumpURL, THREE.RedFormat), load(planeURL)])

const sun = new THREE.Vector3(1, 0, 0)
const lakes = { value: 1 }
const reliefUniforms = { uRelief: { value: 0 }, uReliefSun: { value: sun }, uReliefMoon: { value: new THREE.Vector3(-1, 0, 0) }, uMoonlight: { value: 0 } }
const earthMaterial = new THREE.MeshStandardMaterial({ map: earth, roughness: 0.9, metalness: 0, bumpMap: bump, bumpScale: 7 })
earthMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, { oceanMask: { value: ocean }, elevationMap: { value: bump }, uLakes: lakes })
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform sampler2D oceanMask;\nuniform sampler2D elevationMap;\nuniform float uLakes;\nvoid main() {')
  shader.fragmentShader = shader.fragmentShader.replace('#include <bumpmap_pars_fragment>', HEIGHT_OF + THREE.ShaderChunk.bumpmap_pars_fragment.replace(/texture2D\( bumpMap, ([^)]+) \)\.x/g, 'heightOf( texture2D( bumpMap, $1 ).x )'))
  // As in App.jsx, but for the first two lines: where the mask says water, the map's grey for lakes becomes the white of the sea
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
float oceanFactor = texture2D(oceanMask, vMapUv).r;
diffuseColor.rgb *= mix(texture2D(map, vMapUv).r, 1.0, oceanFactor * uLakes);
float elevation = min(1.0, heightOf(texture2D(elevationMap, vMapUv).r));
vec3 tinted = diffuseColor.rgb;
tinted.r -= 0.07;
tinted.g -= 0.04;
tinted.b += 0.02;
diffuseColor.rgb = mix(diffuseColor.rgb, tinted, oceanFactor);
float landFactor = 1.0 - oceanFactor;
float elevGrey = mix(0.55, 1.0, elevation);
vec3 elevColor = vec3(elevGrey);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * elevColor, landFactor * 0.2);`)
  addRelief(shader, reliefUniforms, innerWidth <= 760 ? 9 : 16)
}
scene.add(new THREE.Mesh(new THREE.SphereGeometry(2, 96, 96), earthMaterial))

const sunLight = new THREE.DirectionalLight(0xffffff, 1.2)
scene.add(new THREE.AmbientLight(0xffffff, 0.3), sunLight)

const airs = { colours: createColours(), now: createAirNow(), scattered: createScattered(innerWidth <= 760 ? 10 : 16) }
for (const air of Object.values(airs)) { air.material.uniforms.uOpacity.value = 1; air.material.uniforms.uSun.value = sun; scene.add(air) }

const night = new THREE.Mesh(new THREE.SphereGeometry(2.003, 128, 128), new THREE.ShaderMaterial({
  uniforms: { sunDirection: { value: sun }, sunDeclination: { value: 0 }, overlayIntensity: { value: 0.65 } },
  vertexShader: 'varying vec3 vN; varying vec3 vToEye; void main(){ vN = normalize(position); vToEye = cameraPosition - position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 sunDirection; uniform float sunDeclination; uniform float overlayIntensity; varying vec3 vN; varying vec3 vToEye;
    void main(){
      vec3 n = normalize(vN); float a = degrees(acos(clamp(dot(n, sunDirection), -1.0, 1.0))); float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
      float w = 12.6 * mix(1.0, 1.4, 1.0 - cos(radians(abs(lat)))) * (1.0 + abs(lat - sunDeclination) / 90.0 * 0.5); w = clamp(w, 12.0, 28.0);
      float d = pow(smoothstep(0.0, 1.0, (a - (90.0 - w * 0.5)) / w), 1.5);
      float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.01;
      gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(d * overlayIntensity + dither, 0.0, 1.0) * smoothstep(0.045, 0.055, dot(n, normalize(vToEye)))); }`,
  transparent: true, depthWrite: false,
}))
night.renderOrder = -2
scene.add(night)

const graticule = new THREE.Group(), graticuleMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.15, depthWrite: false })
for (const { geometry } of GRATICULE.features) {
  for (const line of geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates) {
    graticule.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line.map(([lon, lat]) => latLonToVector3(lat, lon, 2.004))), graticuleMaterial))
  }
}
scene.add(graticule)

// ---------------------------------------------------------------- the flight: a simpler line than the app's, in the same colours
const STEPS = 240, SIDES = 8, RADIUS = 2.01
const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).rotateY(Math.PI), new THREE.MeshBasicMaterial({ map: planeTexture, transparent: true, side: THREE.DoubleSide, depthWrite: false }))
plane.renderOrder = 8
scene.add(plane)
let route = null

function layOut(name) {
  if (route) for (const mesh of [route.flown, route.ahead]) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose() }
  const { from, to } = FLIGHTS[name], km = distanceKm(from, to)
  const a = latLonToVector3(from.lat, from.lon, 1), b = latLonToVector3(to.lat, to.lon, 1), angle = a.angleTo(b)
  const pointAt = (u, out = new THREE.Vector3()) => out.copy(a).multiplyScalar(Math.sin((1 - u) * angle)).addScaledVector(b, Math.sin(u * angle)).normalize()
  const headingAt = (u, out = new THREE.Vector3()) => out.copy(a).multiplyScalar(-Math.cos((1 - u) * angle)).addScaledVector(b, Math.cos(u * angle)).normalize()
  const scale = Math.min(1, Math.max(0.45, km / 2500))      // as in flightScene.js: closer on short flights
  const points = Array.from({ length: 121 }, (_, i) => pointAt(i / 120).multiplyScalar(RADIUS))
  const curve = new THREE.CatmullRomCurve3(points)
  const geometry = new THREE.TubeGeometry(curve, STEPS, 0.0022 * scale, SIDES)
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3))
  const flown = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true }))
  flown.renderOrder = 6
  const ahead = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }))
  ahead.renderOrder = 5
  scene.add(flown, ahead)
  // The camera looks north, as in the app: from the right of the plane, or its left
  const side = new THREE.Vector3().crossVectors(pointAt(0.5), headingAt(0.5)).y >= 0 ? 1 : -1
  route = { km, lasts: estimateFlightHours(km) * HOUR, pointAt, headingAt, scale, side, flown, ahead }
}

const latLonOf = ({ x, y, z }) => ({ lat: Math.asin(Math.min(1, Math.max(-1, y))) / D2R, lon: ((Math.atan2(z, -x) / D2R - 180) % 360 + 540) % 360 - 180 })

// ---------------------------------------------------------------- the moment
const state = { flight: 'atlantic', u: 0.42, day: 171, hour: 20, glow: 'colours', view: 'beside' }
const placeNow = () => latLonOf(route.pointAt(state.u))
/** The hour is by the sun where the plane is: noon is when the sun is highest. */
const timeAt = (hour = state.hour) => JANUARY + state.day * DAY + (hour - placeNow().lon / 15) * HOUR
const sunAngleAt = (hour) => { const { lat, lon } = placeNow(); return getSunAngle(lat, lon, new Date(timeAt(hour))) }

/** The hour when the sun is this far from overhead, in the evening or in the morning; the nearest to it if it never is. */
function hourOf(angle, isEvening) {
  let best = 12, miss = Infinity
  for (let h = isEvening ? 12 : 0, before = sunAngleAt(h); h < (isEvening ? 24 : 12); h += 0.02) {
    const after = sunAngleAt(h + 0.02)
    if ((before - angle) * (after - angle) <= 0) return h + 0.02 * (angle - before) / (after - before || 1)
    if (Math.abs(after - angle) < miss) { miss = Math.abs(after - angle); best = h + 0.02 }
    before = after
  }
  return best
}

const dateText = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const frame = { n: new THREE.Vector3(), course: new THREE.Vector3(), abeam: new THREE.Vector3(), p: new THREE.Vector3() }
const frameAt = (u, out) => {
  route.pointAt(u, out.n); route.headingAt(u, out.course); out.abeam.crossVectors(out.course, out.n)
  out.p.copy(out.n).multiplyScalar(RADIUS + 0.012 * route.scale)
  return out
}

function show() {
  const time = timeAt(), { latitude, longitude } = getSubsolarPoint(new Date(time))
  sun.copy(latLonToVector3(latitude, longitude, 1))
  sunLight.position.copy(sun).multiplyScalar(10)
  night.material.uniforms.sunDeclination.value = latitude

  // The line: each place in the light of the moment the plane is there
  const colours = route.flown.geometry.attributes.color, at = new THREE.Vector3()
  const angles = Array.from({ length: STEPS + 1 }, (_, i) => {
    const { lat, lon } = latLonOf(route.pointAt(i / STEPS, at))
    return getSunAngle(lat, lon, new Date(time + (i / STEPS - state.u) * route.lasts))
  })
  for (let i = 0; i <= STEPS; i++) {
    const { r, g, b } = lightColour(angles[i], angles[Math.min(STEPS, i + 1)] > angles[Math.max(0, i - 1)])
    for (let j = 0; j <= SIDES; j++) colours.setXYZ(i * (SIDES + 1) + j, r, g, b)
  }
  colours.needsUpdate = true
  route.flown.geometry.setDrawRange(0, Math.round(state.u * STEPS) * SIDES * 6)

  const angle = sunAngleAt(state.hour), high = 90 - angle
  const isClose = state.view === 'beside'
  scene.background.copy(DAY_SKY).lerp(NIGHT_SKY, isClose ? skyDarkness(angle) : 0)
  reliefUniforms.uRelief.value = isClose ? 1 : 0
  for (const [name, air] of Object.entries(airs)) { air.visible = name === state.glow; air.material.uniforms.uCloseness.value = isClose ? 1 : 0 }

  // The time of day and the season of this place: the same sums as in colours.js
  const here = route.pointAt(state.u, at), east = new THREE.Vector3().crossVectors(UP, here), level = sun.clone().addScaledVector(here, -here.dot(sun))
  const summer = Math.min(1, Math.max(-1, 3.6 * here.y * sun.y)), evening = -level.dot(east) / Math.max(level.length() * east.length(), 0.0001)
  const season = Math.abs(summer) < 0.25 ? 'neither summer nor winter' : `${Math.abs(summer) < 0.7 ? 'mild ' : ''}${summer > 0 ? 'summer' : 'winter'}`
  $('date').textContent = dateText.format(new Date(JANUARY + state.day * DAY))
  $('clock').textContent = `${String(Math.floor(state.hour)).padStart(2, '0')}:${String(Math.floor(state.hour % 1 * 60)).padStart(2, '0')}`
  $('sun').textContent = `${Math.abs(high).toFixed(1)}° ${high >= 0 ? 'above' : 'below'} the horizon`
  $('season').textContent = `${evening < 0 ? 'morning' : 'evening'}, ${season}`
  $('hour').value = state.hour
  $('along').value = state.u
}

// ---------------------------------------------------------------- the camera: OrbitControls, around the plane or around the globe
const FOV = 52, NARROW_FOV = 62, USUAL_FOV = 75
const turn = new THREE.Matrix4(), old = new THREE.Matrix4(), rotation = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0)
function orbitAround(target, up) {
  camera.up.copy(up)
  controls.target.copy(target)
  controls._quat.setFromUnitVectors(up, UP)      // OrbitControls reads the camera's up only when it is made
  controls._quatInverse.copy(controls._quat).invert()
  controls.update()
}

/** Where the app's camera is beside the plane, half-way through a long flight. */
function look() {
  const isNarrow = innerWidth < innerHeight, { n, course, abeam, p } = frameAt(state.u, frame)
  plane.visible = true
  if (state.view === 'beside') {
    const aside = 26 * route.side * D2R, high = 31 * D2R, distance = 0.72 * route.scale * (isNarrow ? 1.2 : 1)
    camera.position.copy(p).addScaledVector(course, -distance * Math.cos(high) * Math.cos(aside)).addScaledVector(abeam, distance * Math.cos(high) * Math.sin(aside)).addScaledVector(n, distance * Math.sin(high))
    camera.fov = isNarrow ? NARROW_FOV : FOV
    Object.assign(controls, { minDistance: 0.12, maxDistance: 1.6 })
    orbitAround(p.clone().addScaledVector(course, 0.10 * route.scale), n)
  } else {
    camera.position.copy(n).multiplyScalar(3.5 * (camera.aspect < 0.8 ? 1.25 : 1))
    camera.fov = USUAL_FOV
    Object.assign(controls, { minDistance: 2.35, maxDistance: 4.5 })
    orbitAround(new THREE.Vector3(), UP)
  }
  camera.updateProjectionMatrix()
}

/** The plane moves on: beside it, the camera goes with it and keeps the angle it was given. */
function moveAlong(u) {
  if (state.view === 'beside') {
    const { n, course, abeam } = frameAt(state.u, frame)
    old.makeBasis(course, n, abeam).transpose()
    const next = frameAt(u, frame)
    rotation.setFromRotationMatrix(turn.makeBasis(next.course, next.n, next.abeam).multiply(old))
    camera.position.applyQuaternion(rotation)
    orbitAround(controls.target.clone().applyQuaternion(rotation), next.n)
  }
  state.u = u
}

function placePlane() {
  const { n, course, p } = frameAt(state.u, frame)
  const pixel = 2 * slopeOf(camera.fov) / innerHeight
  const size = Math.max(0.026 * route.scale, 20 * pixel * camera.position.distanceTo(p))
  plane.position.copy(p).addScaledVector(course, size * 0.42)
  plane.quaternion.setFromRotationMatrix(turn.makeBasis(new THREE.Vector3().crossVectors(course, n), n, course.clone().negate()))
  plane.scale.setScalar(size)
}

// ---------------------------------------------------------------- controls
const press = (group, value) => { for (const b of document.querySelectorAll(`[data-${group}]`)) b.setAttribute('aria-pressed', b.dataset[group] === String(value)) }
function set(changes = {}) {
  const isNewFlight = !route || (changes.flight !== undefined && changes.flight !== state.flight)
  const isNewView = changes.view !== undefined && changes.view !== state.view
  if (isNewFlight) { state.flight = changes.flight ?? state.flight; layOut(state.flight) }
  if (isNewView) state.view = changes.view
  if (changes.u !== undefined) { if (isNewFlight || isNewView) state.u = changes.u; else moveAlong(changes.u) }
  for (const key of ['day', 'hour', 'glow']) if (changes[key] !== undefined) state[key] = changes[key]
  if (isNewFlight || isNewView) look()
  for (const group of ['flight', 'view', 'glow', 'day']) press(group, state[group])
  show()
}
for (const group of ['flight', 'view', 'glow']) for (const b of document.querySelectorAll(`[data-${group}]`)) b.onclick = () => set({ [group]: b.dataset[group] })
for (const b of document.querySelectorAll('[data-day]')) b.onclick = () => set({ day: +b.dataset.day })
for (const b of document.querySelectorAll('[data-sun]')) b.onclick = () => { setPlaying(false); set({ hour: hourOf(91.5, b.dataset.sun === 'sunset') }) }
$('hour').oninput = (e) => { setPlaying(false); set({ hour: +e.target.value }) }
$('along').oninput = (e) => set({ u: +e.target.value })
$('lakes').onchange = (e) => { lakes.value = e.target.checked ? 1 : 0 }
$('graticule').onchange = (e) => { graticule.visible = e.target.checked }
$('moon').onchange = (e) => { for (const u of [reliefUniforms.uMoonlight, ...Object.values(airs).map((air) => air.material.uniforms.uMoonlight)]) u.value = e.target.checked ? 1 : 0 }
for (const [id, name, text] of [['colour', 'uColour', (v) => `${v}×`], ['difference', 'uDifference', (v) => v === 0 ? 'none' : v === 2 ? 'as chosen' : `${v}×`]]) {
  const update = () => { const v = +$(id).value; airs.colours.material.uniforms[name].value = v; $(`${id}Value`).textContent = text(v) }
  $(id).oninput = update
  update()
}

let isPlaying = false, last = 0
const setPlaying = (on) => { isPlaying = on; $('play').classList.toggle('on', on); $('play').setAttribute('aria-label', on ? 'Pause' : 'Let the time run') }
$('play').onclick = () => setPlaying(!isPlaying)

function resize() {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)

function loop(now) {
  requestAnimationFrame(loop)
  const elapsed = Math.min(100, now - last)
  last = now
  if (isPlaying) set({ hour: (state.hour + elapsed / 1000 / 6) % 24 })      // an hour in six seconds
  const { n } = frameAt(state.u, frame)
  for (const u of [reliefUniforms.uReliefMoon, ...Object.values(airs).map((air) => air.material.uniforms.uMoon)]) u.value.copy(n)      // the moon, when it is on, is overhead
  controls.update()
  placePlane()
  renderer.render(scene, camera)
}

if (innerWidth <= 760) $('panel').open = false
resize()
set()
set({ hour: hourOf(93, true) })
document.body.classList.add('ready')
requestAnimationFrame(loop)
window.__study = { set, look, state, camera, controls, airs, hourOf, renderer }
