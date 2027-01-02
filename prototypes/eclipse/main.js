import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createAir } from '../../src/utils/air.js'
import { addRelief, HEIGHT_OF } from '../../src/utils/relief.js'
import { latLonToVector3, getViewportScale, slopeOf } from '../../src/utils/geoUtils.js'
import { layOut } from '../../src/utils/flightScene.js'
import { createSearchedFlight } from '../../src/utils/searchedFlight.js'
import { createGlobeCamera, viewOfRoute, USUAL_FOV } from '../../src/utils/globeCamera.js'
import { createCameraView } from '../../src/utils/cameraView.js'
import { createSkyClock } from '../../src/utils/skyClock.js'
import { setLabelsPaper } from '../../src/utils/sceneUtils.js'
import { createEclipseLayer } from '../../src/utils/eclipseLayer.js'
import { seeEclipseAlong, createEclipsePath } from './eclipsePath.js'
import earthURL from '../../public/earth-texture.webp'
import oceanURL from '../../public/ocean-mask.webp'
import bumpURL from '../../public/earth-relief-mobile.avif'
import planeURL from '../../public/plane-icon.svg'
import planePaperURL from '../../public/plane-icon-bw.svg'
import GRATICULE from '../../public/graticule-10.geojson'

const $ = (id) => document.getElementById(id)
const COLOUR = { sky: new THREE.Color('#2a2d31'), ambient: 0.3, overlay: 0.65, line: 0xffffff }, PAPER = { sky: new THREE.Color('#f5f5f5'), ambient: 1.8, overlay: 0.55, line: 0x0f0f0f }      // as in App.jsx
const PLACES = { LIS: [38.7813, -9.1359], TUN: [36.851, 10.2272], CMN: [33.3675, -7.59], JED: [21.6796, 39.1565], MAD: [40.4719, -3.5626] }
const FLIGHTS = { along: ['CMN', 'TUN', '07:45'], across: ['MAD', 'CMN', '07:50'], near: ['LIS', 'TUN', '07:45'], long: ['CMN', 'JED', '07:30'] }

// ---------------------------------------------------------------- scene, as in App.jsx
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
const scene = new THREE.Scene()
scene.background = COLOUR.sky.clone()
const camera = new THREE.PerspectiveCamera(USUAL_FOV, 1, 0.01, 1000)
camera.position.copy(latLonToVector3(30, 5, 3.5))
const controls = new OrbitControls(camera, renderer.domElement)
Object.assign(controls, { enableDamping: true, dampingFactor: 0.05, rotateSpeed: 0.25, enablePan: false, enableZoom: false, minDistance: 2.1, maxDistance: 5 })

const load = (url, format) => new Promise((resolve, reject) => {
  const texture = new THREE.TextureLoader().load(url, () => resolve(texture), undefined, reject)
  if (format) texture.format = format
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
})
const [earth, ocean, bump, planeTexture, planePaperTexture] = await Promise.all([load(earthURL, THREE.RedFormat), load(oceanURL, THREE.RedFormat), load(bumpURL, THREE.RedFormat), load(planeURL), load(planePaperURL)])
await document.fonts?.load('11px ABCRepro').catch(() => {})

const oceanMask = { value: ocean }, noOcean = new THREE.Texture()
const reliefUniforms = { uRelief: { value: 0 }, uReliefSun: { value: new THREE.Vector3(1, 0, 0) }, uReliefMoon: { value: new THREE.Vector3(-1, 0, 0) }, uMoonlight: { value: 0 } }
const earthMaterial = new THREE.MeshStandardMaterial({ map: earth, roughness: 0.9, metalness: 0, bumpMap: bump, bumpScale: 7 })
earthMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, { oceanMask, elevationMap: { value: bump } })
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform sampler2D oceanMask;\nuniform sampler2D elevationMap;\nvoid main() {')
  shader.fragmentShader = shader.fragmentShader.replace('#include <bumpmap_pars_fragment>', HEIGHT_OF + THREE.ShaderChunk.bumpmap_pars_fragment.replace(/texture2D\( bumpMap, ([^)]+) \)\.x/g, 'heightOf( texture2D( bumpMap, $1 ).x )'))
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
float oceanFactor = texture2D(oceanMask, vMapUv).r;
diffuseColor.rgb *= mix(texture2D(map, vMapUv).r, 1.0, oceanFactor);
float elevation = min(1.0, heightOf(texture2D(elevationMap, vMapUv).r));
vec3 tinted = diffuseColor.rgb - vec3(0.07, 0.04, -0.02);
diffuseColor.rgb = mix(diffuseColor.rgb, tinted, oceanFactor);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(0.55, 1.0, elevation), (1.0 - oceanFactor) * 0.2);`)
  addRelief(shader, reliefUniforms, innerWidth <= 760 ? 9 : 16)
}
scene.add(new THREE.Mesh(new THREE.SphereGeometry(2, 96, 96), earthMaterial))

const ambient = new THREE.AmbientLight(0xffffff, 0.3), sunLight = new THREE.DirectionalLight(0xffffff, 1.2), air = createAir()
air.material.uniforms.uOpacity.value = 1
scene.add(ambient, sunLight, air)

const night = new THREE.Mesh(new THREE.SphereGeometry(2.003, 128, 128), new THREE.ShaderMaterial({
  uniforms: { sunDirection: { value: new THREE.Vector3() }, sunDeclination: { value: 0 }, overlayIntensity: { value: 0.65 } },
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

const eclipseLayer = createEclipseLayer()
scene.add(eclipseLayer.group)

const graticule = new THREE.Group(), graticuleMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false })
for (const { geometry } of GRATICULE.features) {
  for (const line of geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates) graticule.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line.map(([lon, lat]) => latLonToVector3(lat, lon, 2.004))), graticuleMaterial))
}
scene.add(graticule)

const glow = document.createElement('canvas')
glow.width = glow.height = 64
{
  const c = glow.getContext('2d'), g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  for (const [at, alpha] of [[0, 1], [0.15, 0.6], [0.5, 0.15], [1, 0]]) g.addColorStop(at, `rgba(255,255,255,${alpha})`)
  c.fillStyle = g
  c.fillRect(0, 0, 64, 64)
}

// ---------------------------------------------------------------- the flight, as in the app
const globeCamera = createGlobeCamera(camera, controls, () => {}), cameraView = createCameraView(camera)
const searched = createSearchedFlight({ planeTexture, planePaperTexture, glowTexture: new THREE.CanvasTexture(glow), camera, globeCamera })
scene.add(searched.group)
const skyClock = createSkyClock()

const state = { flight: 'along', marks: 'suns', view: 'globe', mode: 'screen' }
let marks = null, progress = 0, isPlaying = false, isScrubbing = false, isTurning = false
const size = () => ({ width: innerWidth, height: innerHeight })
const airport = (code) => ({ code, lat: PLACES[code][0], lon: PLACES[code][1] })
const inHours = (minutes) => `${Math.floor(Math.round(minutes) / 60)}h ${Math.round(minutes) % 60}m`

function begin() {
  const [from, to, at] = FLIGHTS[state.flight]
  const route = layOut({ from: airport(from), to: airport(to), departure: `2027-08-02T${at}:00Z` }), view = viewOfRoute(route, size())
  searched.begin(route, { moon: [], viewportScale: getViewportScale(innerWidth), view, isFollowing: false })
  const seen = seeEclipseAlong(route), { flight } = searched
  // Pixels for each km, in the middle of the picture when the whole route is seen
  const pixelsPerKm = 2 / 6371 * innerHeight / 2 / slopeOf(view.fov) / (view.distance - 2)
  const own = marks = createEclipsePath(flight, seen, { pixelsPerKm, isPaper: state.mode === 'paper' })
  marks.style = state.marks
  flight.group.add(marks.group)
  const { show, setPaper, dispose } = flight, screen = new THREE.Vector2()
  flight.show = (now) => { show(now); own.show(now, renderer.getDrawingBufferSize(screen), renderer.getPixelRatio()) }
  flight.setPaper = (paper) => { setPaper(paper); own.setPaper(paper) }
  flight.dispose = () => { dispose(); own.dispose() }

  $('route').textContent = `${from} – ${to}`
  const { minutes, isTotal, contacts } = seen, last = route.lasts / 60_000
  $('facts').innerHTML = [
    ['Take-off', `${at} UTC`],
    isTotal ? ['Totality', `${inHours(minutes.c2)} to ${inHours(minutes.c3)}`] : ['Most covered', `${Math.round(contacts.maximum.obscuration * 100)}% at ${inHours(minutes.maximum)}`],
    ['Partial', `${!(minutes.c1 >= 1) ? 'take-off' : inHours(minutes.c1)} to ${minutes.c4 === null ? 'landing' : inHours(minutes.c4)}`],
    ['Landing', inHours(last)],
  ].map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join('')
}

function setMode() {
  const isPaper = state.mode === 'paper', look = isPaper ? PAPER : COLOUR
  document.body.classList.toggle('paper', isPaper)
  scene.background.copy(look.sky)
  ambient.intensity = look.ambient
  night.material.uniforms.overlayIntensity.value = look.overlay
  graticuleMaterial.color.setHex(look.line)
  earthMaterial.bumpScale = isPaper ? 0 : 7
  oceanMask.value = isPaper ? noOcean : ocean
  air.visible = !isPaper
  setLabelsPaper(isPaper ? 1 : 0)
  eclipseLayer.setPaper(isPaper ? 1 : 0)
  searched.setPaper(isPaper)
}

// ---------------------------------------------------------------- controls
const press = (group) => { for (const b of document.querySelectorAll(`[data-${group}]`)) b.setAttribute('aria-pressed', b.dataset[group] === state[group]) }
const setPlaying = (on) => { isPlaying = on; $('play').textContent = on ? 'Pause' : 'Play' }
const land = () => { setPlaying(false); progress = 1 }
const choose = {
  flight() { begin(); land() },
  marks() { marks.style = state.marks },
  view() {},
  mode: setMode,
}
for (const group of Object.keys(choose)) for (const b of document.querySelectorAll(`[data-${group}]`)) b.onclick = () => { state[group] = b.dataset[group]; press(group); choose[group]() }
$('play').onclick = () => { if (!isPlaying && progress >= 1) progress = 0; setPlaying(!isPlaying) }
$('landed').onclick = land
$('along').oninput = (e) => { isScrubbing = true; setPlaying(false); progress = +e.target.value }
$('along').onchange = () => { isScrubbing = false }
renderer.domElement.addEventListener('pointerdown', () => { isTurning = true; globeCamera.letGo() })
addEventListener('pointerup', () => { isTurning = false })

function resize() {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', () => { resize(); begin(); land() })

const sun = new THREE.Vector3()
let last = 0
function loop(now) {
  requestAnimationFrame(loop)
  const elapsed = Math.min(100, now - last)
  last = now
  globeCamera.update(elapsed)
  const before = progress
  progress = searched.update(elapsed, {
    progress, isPlaying, isWaiting: false, isFollowing: state.view === 'plane', isTurning, isScrubbing,
    screen: { ...size(), top: 20, bottom: $('time').getBoundingClientRect().top }, layers: { moon: 0, aurora: 0, plane: 1 },
  })
  if (progress >= 1 && before < 1 && isPlaying) setPlaying(false)
  if (!isScrubbing) $('along').value = progress
  $('elapsed').textContent = inHours(progress * searched.route.lasts / 60_000)
  $('clock').textContent = `${new Date(searched.time).toISOString().slice(11, 16)} UTC`

  const sky = skyClock.at(searched.timeOf, searched.time, searched.route.leaves, elapsed)
  sun.copy(latLonToVector3(sky.latitude, sky.longitude, 1))
  sunLight.position.copy(sun).multiplyScalar(10)
  night.material.uniforms.sunDirection.value.copy(sun)
  night.material.uniforms.sunDeclination.value = sky.latitude
  air.material.uniforms.uSun.value.copy(sun)
  reliefUniforms.uReliefSun.value.copy(sun)
  air.material.uniforms.uCloseness.value = searched.closeness
  reliefUniforms.uRelief.value = state.mode === 'paper' ? 0 : searched.closeness
  eclipseLayer.update(new Date(sky.ms), sun, sky.latitude)

  controls.update()
  cameraView.draw(() => renderer.render(scene, camera), innerWidth, innerHeight, searched)
}

if (innerWidth <= 760) $('panel').open = false
resize()
for (const group of Object.keys(choose)) press(group)
setMode()
begin()
land()
document.body.classList.add('ready')
requestAnimationFrame(loop)
window.__study = { state, choose, press, marks: () => marks, searched, set: (p) => { setPlaying(false); progress = p }, play: () => { progress = 0; setPlaying(true) } }
