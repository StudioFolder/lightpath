import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import * as A from '../../src/utils/auroraUtils.js'
import TABLES from '../../public/aurora-tables.json'
import earthURL from '../../public/earth-texture.webp'
import oceanURL from '../../public/ocean-mask.webp'
import bumpURL from '../../public/earth-bump-mobile.jpg'
import planeURL from '../../public/plane-icon.svg'
import planeBWURL from '../../public/plane-icon-bw.svg'

A.loadTables(TABLES)
const D2R = Math.PI / 180, R = 2, PATH_R = 2.01
const $ = id => document.getElementById(id)
const isPhone = innerWidth <= 600

const ROUTES = [
  { id: 'SFO-LHR', name: 'San Francisco – London', from: [37.62, -122.38], to: [51.47, -0.45], dep: '2027-01-15T03:30' },
  { id: 'JFK-LHR', name: 'New York – London', from: [40.64, -73.78], to: [51.47, -0.45], dep: '2027-01-15T01:30' },
  { id: 'MXP-NRT', name: 'Milan – Tokyo', from: [45.63, 8.72], to: [35.76, 140.39], dep: '2027-01-15T14:00' },
  { id: 'YVR-FRA', name: 'Vancouver – Frankfurt', from: [49.19, -123.18], to: [50.04, 8.56], dep: '2027-01-15T01:00' },
  { id: 'OSL-TOS', name: 'Oslo – Tromsø', from: [60.2, 11.1], to: [69.68, 18.92], dep: '2027-01-15T18:00' },
  { id: 'SYD-SCL', name: 'Sydney – Santiago', from: [-33.94, 151.18], to: [-33.39, -70.79], dep: '2027-06-15T03:00' },
]

// Geographic unit vector → Lightpath's scene axes (Y up, negative X at 0° longitude as in latLonToVector3)
const toScene = (g, r = 1) => new THREE.Vector3(g[0] * r, g[2] * r, -g[1] * r)

// ---------------------------------------------------------------- scene, as in App.jsx
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
const scene = new THREE.Scene()
scene.background = new THREE.Color('#2a2d31')
const camera = new THREE.PerspectiveCamera(75, 1, 0.01, 1000)
const controls = new OrbitControls(camera, renderer.domElement)
Object.assign(controls, { enableDamping: true, dampingFactor: 0.05, rotateSpeed: 0.4, enablePan: false, minDistance: 2.5, maxDistance: 4 })

let pendingImages = 0
const grey = url => { pendingImages++; const t = new THREE.TextureLoader().load(url, () => { pendingImages-- }); t.format = THREE.RedFormat; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t }
const earthTex = grey(earthURL), oceanTex = grey(oceanURL), bumpTex = grey(bumpURL), noOcean = new THREE.Texture()
let earthUniforms = null
const earthMat = new THREE.MeshStandardMaterial({ map: earthTex, roughness: 0.9, metalness: 0, bumpMap: bumpTex, bumpScale: 7 })
earthMat.onBeforeCompile = shader => {
  shader.uniforms.oceanMask = { value: paper ? noOcean : oceanTex }
  shader.uniforms.elevationMap = { value: bumpTex }
  earthUniforms = shader.uniforms
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform sampler2D oceanMask;\nuniform sampler2D elevationMap;\nvoid main() {')
    .replace('#include <map_fragment>', `diffuseColor.rgb *= texture2D(map, vMapUv).rrr;
      float oceanFactor = texture2D(oceanMask, vMapUv).r;
      float elevation = texture2D(elevationMap, vMapUv).r;
      vec3 tinted = diffuseColor.rgb; tinted.r -= 0.07; tinted.g -= 0.04; tinted.b += 0.02;
      diffuseColor.rgb = mix(diffuseColor.rgb, tinted, oceanFactor);
      float landFactor = 1.0 - oceanFactor;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(mix(0.55, 1.0, elevation)), landFactor * 0.2);`)
}
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R, 96, 96), earthMat))

const glow = new THREE.Mesh(new THREE.SphereGeometry(2.05, 64, 64), new THREE.ShaderMaterial({
  uniforms: { glowColor: { value: new THREE.Vector3(3, 3.5, 5) } },
  vertexShader: 'varying vec3 vNormal; void main(){ vNormal = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 glowColor; varying vec3 vNormal; void main(){ float i = pow(0.6 - dot(vNormal, vec3(0.0,0.0,1.0)), 2.0); gl_FragColor = vec4(glowColor,1.0) * i; }',
  side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }))
scene.add(glow)
const ambient = new THREE.AmbientLight(0xffffff, 0.3), sunLight = new THREE.DirectionalLight(0xffffff, 1.2)
scene.add(ambient, sunLight)

const sunDir = new THREE.Vector3(1, 0, 0)
const night = new THREE.Mesh(new THREE.SphereGeometry(2.003, 128, 128), new THREE.ShaderMaterial({
  uniforms: { sunDirection: { value: sunDir }, sunDeclination: { value: 0 }, overlayIntensity: { value: 0.65 } },
  vertexShader: 'varying vec3 vN; void main(){ vN = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform vec3 sunDirection; uniform float sunDeclination; uniform float overlayIntensity; varying vec3 vN;
    void main(){
      vec3 n = normalize(vN); float a = degrees(acos(clamp(dot(n, sunDirection), -1.0, 1.0))); float lat = degrees(asin(clamp(n.y,-1.0,1.0)));
      float w = 12.6 * mix(1.0, 1.4, 1.0 - cos(radians(abs(lat)))) * (1.0 + abs(lat - sunDeclination) / 90.0 * 0.5); w = clamp(w, 12.0, 28.0);
      float d = pow(smoothstep(0.0, 1.0, (a - (90.0 - w * 0.5)) / w), 1.5);
      float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.01;
      gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(d * overlayIntensity + dither, 0.0, 1.0)); }`,
  transparent: true, depthWrite: false }))
scene.add(night)

// ---------------------------------------------------------------- data as textures
const floatTex = (data, w, h) => { const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t }
// Position in the magnetic field for every place on Earth
const FW = 480, FH = 241
const fwdTex = (() => {
  const d = new Float32Array(FW * FH * 4), o = [0, 0, 0]
  for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) { A.magVector(-90 + j * 0.75, i * 0.75, o); d.set(o, (j * FW + i) * 4) }
  return floatTex(d, FW, FH)
})()
// Chance towards the pole (r), towards the equator (g), brightness of the oval (b), by |magnetic latitude| and local time
const CW = 192, CH = 221
const chanceData = new Float32Array(CW * CH * 2 * 4), chanceTex = floatTex(chanceData, CW, CH * 2)
function smoothSample(f, nM, nT, y, x) {
  const c = (a, b, d, e, t) => b + 0.5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a)))
  const y0 = Math.floor(y), x0 = Math.floor(x), q = []
  for (let j = -1; j < 3; j++) { const k = Math.min(Math.max(y0 + j, 0), nM - 1) * nT, g = i => f[k + ((x0 + i) % nT + nT) % nT]; q.push(c(g(-1), g(0), g(1), g(2), x - x0)) }
  return Math.max(0, c(q[0], q[1], q[2], q[3], y - y0))
}
// The light to draw, from 35° to 90° magnetic latitude. The model is uneven where the aurora is far too weak to see, and stops dead at 50°,
// so it is smoothed over about 1.5° and 1 hour, and the last traces (well under the 1 erg an eye needs) run out to nothing with no edge.
const LM = 56, LT = 48
function lightField(at) {
  const a = new Float32Array(LM * LT), b = new Float32Array(LM * LT), G = (d, w) => Math.exp(-0.5 * (d / w) ** 2)
  for (let m = 0; m < LM; m++) { const w = Math.min(2 * 0.42 / Math.max(Math.cos((35 + m) * D2R), 0.02), 40)      // the same distance on the ground at every latitude
    for (let t = 0; t < LT; t++) { let sum = 0, n = 0; for (let d = -24; d < 24; d++) { const g = G(d, w); sum += g * (m < 10 ? 0 : at((m - 10) * LT + (t + d + LT) % LT)); n += g } a[m * LT + t] = sum / n } }
  for (let m = 0; m < LM; m++) for (let t = 0; t < LT; t++) { let sum = 0, n = 0
    for (let d = -5; d <= 5; d++) { const g = G(d, 1.5), over = m + d > LM - 1, k = over ? 2 * (LM - 1) - m - d : Math.max(m + d, 0); sum += g * a[k * LT + (over ? (t + 24) % LT : t)]; n += g }      // across the pole, the other side of the clock
    const f = sum / n, seen = f * f / (f + 0.3); b[m * LT + t] = seen / (seen + 2) }
  return b
}
function fillChance(flight) {
  const kp = flight.drawnKp, k0 = Math.min(Math.floor(kp), 8), tk = kp - k0
  for (const h of [0, 1]) {
    const f = flight.fieldsFor(h === 1).mean, F = A.fluxFields(flight.doy, h === 1), lum = lightField(i => F[k0][i] * (1 - tk) + F[k0 + 1][i] * tk)      // brightness follows the energy that arrives
    for (let j = 0; j < CH; j++) for (let i = 0; i < CW; i++) {
      const o = ((h * CH + j) * CW + i) * 4, y = j * 0.25, x = i / 4
      chanceData[o] = smoothSample(f.pole, A.G.nM, A.G.nT, y / A.G.dm, x)
      chanceData[o + 1] = smoothSample(f.equator, A.G.nM, A.G.nT, y / A.G.dm, x)
      chanceData[o + 3] = smoothSample(f.any, A.G.nM, A.G.nT, y / A.G.dm, x)
      chanceData[o + 2] = smoothSample(lum, LM, LT, y, x)
    }
  }
  chanceTex.needsUpdate = true
}

const shared = {
  uSun: { value: sunDir }, uSunMlon: { value: 0 }, uFwd: { value: fwdTex }, uChance: { value: chanceTex },
  uPx: { value: new THREE.Vector2(1, 1) }, uDpr: { value: 1 }, uPaper: { value: 0 },
}
const GLSL = `
  precision highp float; precision highp sampler2D;
  uniform vec3 uSun; uniform float uSunMlon; uniform float uPaper;
  const float PI = 3.14159265359;
  vec4 grid(sampler2D t, vec2 p, ivec2 n, int row){           // bilinear, wrapping in x
    vec2 f = floor(p); vec2 w = p - f; int x0 = int(mod(f.x, float(n.x))), x1 = int(mod(f.x + 1.0, float(n.x)));
    int y0 = clamp(int(f.y), 0, n.y - 1), y1 = min(y0 + 1, n.y - 1);
    return mix(mix(texelFetch(t, ivec2(x0, row + y0), 0), texelFetch(t, ivec2(x1, row + y0), 0), w.x), mix(texelFetch(t, ivec2(x0, row + y1), 0), texelFetch(t, ivec2(x1, row + y1), 0), w.x), w.y); }
  float darkness(vec3 n){ return 1.0 - smoothstep(-0.27564, -0.17365, dot(n, uSun)); }   // sun 16° and 10° below the horizon
  float mltOf(float mlon){ return mod(12.0 + (mlon - uSunMlon) / 15.0, 24.0); }`
const CHANCE = `
  uniform sampler2D uChance;
  vec4 chanceAt(float mlat, float mlt){ float y = (abs(mlat) - 35.0) * 4.0; if (y < 0.0) return vec4(0.0);
    return grid(uChance, vec2(mlt * 8.0, y), ivec2(${CW}, ${CH}), mlat < 0.0 ? ${CH} : 0); }`

// ---------------------------------------------------------------- the oval, as a volume of light
const ovalUniforms = { ...shared, uScale: { value: 1.5 }, uPlane: { value: new THREE.Vector3(0, 1, 0) }, uSeen: { value: 0 } }
const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 1, 3, 2]); return g }

// The strength of the aurora over each polar region, drawn once per moment into two small round maps that the volume reads
const MAP = 512, sky = new THREE.WebGLRenderTarget(MAP * 2, MAP, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false })
const bakeScene = new THREE.Scene(), bakeCamera = new THREE.Camera(); let stale = true
bakeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: ovalUniforms, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `${GLSL}${CHANCE} uniform sampler2D uFwd; uniform vec3 uPlane; uniform float uSeen; varying vec2 vUv;
    void main(){
      float south = step(0.5, vUv.x); vec2 q = (vec2(fract(vUv.x * 2.0), vUv.y) * 2.0 - 1.0) * 0.6; float k = dot(q, q); vec3 n = vec3(2.0 * q.x, 1.0 - k, 2.0 * q.y) / (1.0 + k); if (south > 0.5) n.y = -n.y;
      float lat = degrees(asin(clamp(n.y, -1.0, 1.0))), lon = degrees(atan(-n.z, n.x));
      vec3 m = normalize(grid(uFwd, vec2(mod(lon, 360.0) / 0.75, (lat + 90.0) / 0.75), ivec2(${FW}, ${FH}), 0).xyz); float t = mltOf(degrees(atan(m.y, m.x))), mlat = degrees(asin(clamp(abs(m.z), 0.0, 1.0)));
      float b = chanceAt(degrees(asin(clamp(m.z, -1.0, 1.0))), t).b, d = degrees(acos(clamp(dot(n, uPlane), -1.0, 1.0))), noon = abs(t - 12.0);
      gl_FragColor = vec4(b * mix(0.05, 1.0, darkness(n)) * mix(0.72, 1.1, uSeen * (1.0 - smoothstep(3.0, 13.0, d))), (1.0 - smoothstep(0.0, 4.0, noon)) * (1.0 - smoothstep(78.0, 87.0, mlat)), b, 1.0);
    }` })))
const bake = () => { stale = false; renderer.setRenderTarget(sky); renderer.render(bakeScene, bakeCamera); renderer.setRenderTarget(null) }
const SKY = `uniform sampler2D uSky;
  vec4 skyAt(vec3 n){ vec2 q = n.xz / (1.0 + abs(n.y)) / 0.6; if (dot(q, q) > 0.97) return vec4(0.0); q = q * 0.5 + 0.5; return texture2D(uSky, vec2((q.x + (n.y < 0.0 ? 1.0 : 0.0)) * 0.5, q.y)); }`
const magPole = (() => { const o = [0, 0, 0]; let best = -1, at = null; for (let lat = 75; lat < 90; lat += 0.25) for (let lon = 0; lon < 360; lon += 1) { A.magVector(lat, lon, o); if (o[2] > best) { best = o[2]; at = [lat, lon] } }
  return toScene([Math.cos(at[0] * D2R) * Math.cos(at[1] * D2R), Math.cos(at[0] * D2R) * Math.sin(at[1] * D2R), Math.sin(at[0] * D2R)]) })()
const bodyUniforms = { ...ovalUniforms, uSky: { value: sky.texture }, uPole: { value: magPole } }

// Every line of sight adds up the light it crosses between 92 and 420 km. It is one body: its density falls off gradually with
// height, and its colour turns with height too, from the green of oxygen low down to the red of the thin air above.
const TOP = 420, BOTTOM = 92
const volumeMat = new THREE.ShaderMaterial({
  uniforms: bodyUniforms, transparent: true, depthWrite: false, premultipliedAlpha: true,
  vertexShader: `varying vec3 vP; uniform float uScale; void main(){ vP = position * (1.0 + uScale * ${TOP}.0 / 6371.2); gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0); }`,
  fragmentShader: `precision highp float; uniform float uScale; uniform float uPaper; uniform vec3 uPole; varying vec3 vP; ${SKY}
    const int N = ${isPhone ? 18 : 28}; const vec3 GREEN = vec3(0.20, 1.0, 0.44), RED = vec3(0.92, 0.24, 0.38);
    float height(vec3 p){ return (length(p) / 2.0 - 1.0) * 6371.2 / uScale; }
    float below(float km, float wide){ return 0.72 * exp(-exp((118.0 - km) / (24.0 * wide))) + 0.28 * exp(-exp((150.0 - km) / (46.0 * wide))); }      // share of the light found below this height
    void main(){
      vec3 o = cameraPosition, d = normalize(vP - o); float ro = 2.0 * (1.0 + uScale * ${TOP}.0 / 6371.2), ri = 2.0 * (1.0 + uScale * ${BOTTOM}.0 / 6371.2), b = dot(o, d), h = b * b - dot(o, o), q = h + ro * ro; if (q <= 0.0) discard;
      float t0 = -b - sqrt(q), t1 = -b + sqrt(q), out_ = 1.0; if (h + 4.0 > 0.0) { t1 = -b - sqrt(h + ri * ri); out_ = 0.0; }
      float dt = (t1 - t0) / float(N), grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), km0 = height(o + d * t0), km1, light = 0.0; vec3 tint = vec3(0.0);
      for (int i = 0; i < N; i++) {
        float t = t0 + dt * float(i), km; km1 = height(o + d * (t + dt)); km = 0.5 * (km0 + km1);
        vec3 n = normalize(o + d * (t + dt * mix(0.5, grain, out_))); vec4 s = skyAt(normalize(n + sign(n.y) * uPole * 0.54 * (km - 110.0) / 6481.0));      // down the line of force to where the strength is known
        if (s.r > 0.0) {
          float wide = 0.75 + 0.6 * s.b, dh = max(abs(km1 - km0), 0.5), x = abs(below(km + 0.5 * dh, wide) - below(km - 0.5 * dh, wide)) * dt * 3185.6 / uScale / dh * s.r;
          light += x; tint += x * mix(GREEN, RED, max(smoothstep(115.0, 270.0, km), 0.85 * s.g)); }
        km0 = km1; }
      float a = 1.0 - exp(-0.74 * light); if (a <= 0.0) discard;
      // Screens have only 256 steps per colour: a little noise in each colour, not just in the green, hides them in the faint parts
      vec3 u = fract(vec3(gl_FragCoord.xyx) * vec3(0.1031, 0.1030, 0.0973)); u += dot(u, u.yxz + 33.33); vec3 speck = fract((u.xxy + u.yxx) * u.zyx) + fract((u.yzx + u.zyy) * u.xzy) - 1.0;
      vec3 c = tint / max(light, 1e-5) * a; c = max(c + speck * min(vec3(1.0), c * 255.0) / 255.0, 0.0);
      if (uPaper > 0.5) gl_FragColor = vec4(max(vec3(mix(1.0, 0.15, out_)) * a + speck.x * min(1.0, a * 255.0) / 255.0, 0.0), a); else gl_FragColor = vec4(c, 0.0);
    }` })

// Light adds up but never burns out to a flat patch
const setFieldBlending = on => Object.assign(volumeMat, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: on ? THREE.OneFactor : THREE.OneMinusDstColorFactor, blendDst: on ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor })
setFieldBlending(false)
const oval = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 96), volumeMat); oval.frustumCulled = false; oval.renderOrder = 4; scene.add(oval)

// ---------------------------------------------------------------- lines of equal chance, after Fritz's isochasms
// One green throughout; the chance reads from its opacity, faint where it is low and full where it is high
const ISO_COLOUR = '#7fdc9c'
const hexToRGB = h => [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(',')
const LEVELS = [0.1, 0.2, 0.35, 0.5, 0.65, 0.8]
const isoMat = new THREE.ShaderMaterial({
  uniforms: { ...shared, uAlpha: { value: 1 } }, transparent: true, depthWrite: false,
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `${GLSL}${CHANCE} uniform sampler2D uFwd; uniform float uDpr; uniform float uAlpha; varying vec3 vP;
    vec4 ink(float v){ float t = clamp((v - 0.1) / 0.6, 0.0, 1.0);
      return vec4(uPaper > 0.5 ? vec3(1.0) : vec3(${hexToRGB(ISO_COLOUR)}), mix(0.24, 1.0, t)); }
    const float LEVEL[${LEVELS.length}] = float[${LEVELS.length}](${LEVELS.map(l => l.toFixed(3)).join(',')});
    void main(){
      vec3 n = normalize(vP); float lat = degrees(asin(clamp(n.y, -1.0, 1.0))), lon = degrees(atan(-n.z, n.x));
      vec3 m = normalize(grid(uFwd, vec2(mod(lon, 360.0) / 0.75, (lat + 90.0) / 0.75), ivec2(${FW}, ${FH}), 0).xyz);
      float mlat = degrees(asin(clamp(m.z, -1.0, 1.0))), mlon = degrees(atan(m.y, m.x)); vec4 c = chanceAt(mlat, mltOf(mlon)); float dark = darkness(n);
      float v = c.a * dark, a = 0.0; vec4 colour = ink(v);
      vec2 g = vec2(dFdx(v), dFdy(v)); float slope = max(length(g), 1e-5);
      for (int i = 0; i < ${LEVELS.length}; i++) {
        float half_ = 0.38 * uDpr, d = abs(v - LEVEL[i]) / slope;
        float line = 1.0 - smoothstep(half_ - 0.5, half_ + 0.7, d);
        if (line > a) { a = line; colour = ink(LEVEL[i]); }
      }
      float s = (c.r - c.g) * dark, sl = max(length(vec2(dFdx(s), dFdy(s))), 1e-5);   // dashed: aurora equally likely to north and south
      float step_ = degrees(length(vec2(length(dFdx(n)), length(dFdy(n))))); float dash = smoothstep(0.42, 0.5, abs(fract(mlon / 3.0) - 0.5) * 2.0) * smoothstep(0.008, 0.02, sl / step_);   // only where the balance really turns
      a = max(a, (1.0 - smoothstep(0.38 * uDpr - 0.5, 0.38 * uDpr + 0.7, abs(s) / sl)) * dash * smoothstep(0.1, 0.12, v));
      a *= colour.a * uAlpha; if (a < 0.004) discard; gl_FragColor = vec4(colour.rgb, a);
    }` })
const iso = new THREE.Group(), isoMesh = new THREE.Mesh(new THREE.SphereGeometry(2.0055, 192, 128), isoMat)
isoMesh.renderOrder = 2; iso.add(isoMesh); scene.add(iso)

// The number itself: shown beside the cursor, anywhere inside the lines
const ray = new THREE.Raycaster(), globe = new THREE.Sphere(new THREE.Vector3(), R), pointer = { x: 0, y: 0, on: false }, hit = new THREE.Vector3()
function chanceAt(v) {
  const n = v.clone().normalize(), lat = Math.asin(n.y) / D2R, lon = Math.atan2(-n.z, n.x) / D2R, m = A.toMag(lat, lon)
  return A.darkness(A.sunAltitude(lat, lon, A.subsolar(nowMs()))) * A.sampleField(flight.fieldsFor(m.mlat < 0).mean.any, Math.abs(m.mlat), A.mltOf(m.mlon, shared.uSunMlon.value))
}
function showTip() {
  const tip = $('tip'); let v = 0
  if (pointer.on && iso.visible) { ray.setFromCamera(new THREE.Vector2(pointer.x / innerWidth * 2 - 1, 1 - pointer.y / innerHeight * 2), camera); if (ray.ray.intersectSphere(globe, hit)) v = chanceAt(hit) }
  tip.hidden = v < 0.095; if (tip.hidden) return
  tip.textContent = `${Math.round(v * 100)}%`; tip.style.transform = `translate(${pointer.x + (pointer.x > innerWidth - 70 ? -46 : 13)}px, ${pointer.y - 24}px)`
}
const canHover = matchMedia('(hover: hover)').matches
$('view').addEventListener('pointermove', e => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.on = canHover && e.buttons === 0 })
$('view').addEventListener('pointerdown', () => { pointer.on = false })
$('view').addEventListener('pointerleave', () => { pointer.on = false })

// ---------------------------------------------------------------- the flight
const flightGroup = new THREE.Group(); scene.add(flightGroup)
const planeTex = [planeURL, planeBWURL].map(u => { pendingImages++; const t = new THREE.TextureLoader().load(u, () => { pendingImages-- }); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t })
const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.058, 0.058), new THREE.MeshBasicMaterial({ map: planeTex[0], transparent: true, side: THREE.DoubleSide, depthWrite: false }))
plane.matrixAutoUpdate = false; plane.renderOrder = 8; scene.add(plane)

// Same bands as the app's flight path
function pathColour(angle, setting) {
  const l = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t)
  if (angle < 87) { const t = (angle / 87) ** 2; return [0.15 + t * 0.8, 0.5 + t * 0.45, 1 - t * 0.55] }
  if (angle < 91) return l([1, 0.95, 0.45], [1, 0.4, 0], (angle - 87) / 4)
  if (angle < 96) return l([1, 0.4, 0], setting ? [0.65, 0.03, 0.12] : [0.9, 0.1, 0.25], (angle - 91) / 5)
  if (angle < 102) return setting ? l([0.65, 0.03, 0.12], [0.15, 0.03, 0.32], (angle - 96) / 6) : l([0.9, 0.1, 0.25], [0.45, 0.05, 0.4], (angle - 96) / 6)
  if (angle < 108) return setting ? l([0.15, 0.03, 0.32], [0.03, 0.02, 0.17], (angle - 102) / 6) : l([0.35, 0.05, 0.55], [0.03, 0.02, 0.17], (angle - 102) / 6)
  return [0.01, 0.02, 0.16]
}
const pathGrey = angle => { const v = 1 - A.clamp((angle - 85) / 15, 0, 1); return [v, v, v] }

const PATH_GAP = 0.02        // clear space from the middle of the path to the first ink, measured square to the path
const sightUniforms = { ...shared, uProgress: { value: 0 }, uGap: { value: PATH_GAP }, uAlpha: { value: 1 } }
const sightMat = new THREE.ShaderMaterial({
  uniforms: sightUniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: `${GLSL} attribute vec3 aFrom; attribute vec3 aDir; attribute vec3 aInfo; uniform float uGap; uniform vec2 uPx; uniform float uDpr; varying float vU; varying float vX; varying float vF; varying float vC; varying float vHalf;
    void main(){ float len = aInfo.x * 0.3, gap = uGap / max(aInfo.z, 0.35); vec3 o = normalize(aFrom + aDir * gap / 2.0), q = normalize(aFrom + aDir * (gap + len) / 2.0);
      vec4 a = projectionMatrix * viewMatrix * vec4(o * 2.012, 1.0), b = projectionMatrix * viewMatrix * vec4(q * 2.018, 1.0);
      vec2 d = b.xy / b.w * uPx - a.xy / a.w * uPx; d = length(d) < 1e-4 ? vec2(0.0, 1.0) : normalize(d);
      vec4 c = position.y < 0.5 ? a : b; c.xy += vec2(-d.y, d.x) * position.x * (0.55 * uDpr + 1.0) / uPx * c.w; gl_Position = c;
      vHalf = 0.55 * uDpr; vU = position.y; vX = position.x * (vHalf + 1.0); vF = aInfo.y; vC = aInfo.x; }`,
  fragmentShader: `precision highp float; uniform float uPaper; uniform float uProgress; uniform float uAlpha; varying float vU; varying float vX; varying float vF; varying float vC; varying float vHalf;
    void main(){ float a = (1.0 - smoothstep(vHalf - 0.6, vHalf + 0.7, abs(vX))) * (1.0 - 0.55 * vU) * 0.98 * uAlpha;
      a *= smoothstep(0.0, 1.0, (uProgress - vF) / max(1e-4, min(0.04, 1.0 - vF)));      // nothing ahead of the plane; each stroke fades in once it has passed
      a *= mix(0.05, 1.0, pow(clamp(vC / 0.66, 0.0, 1.0), 1.8)); if (a < 0.004) discard;
      gl_FragColor = vec4(vec3(1.0), a); }` })

let flight = null, progress = 0, paper = false, tube = null, tubeColours = null, sight = null, airports = []
const airportSprite = (code, dark) => { const c = document.createElement('canvas'); c.width = 260; c.height = 110; const x = c.getContext('2d')
  x.fillStyle = dark ? '#0c0c0c' : '#f0f0f0'; x.beginPath(); x.roundRect(0, 0, 260, 110, 55); x.fill(); x.fillStyle = dark ? '#fff' : '#1a1a1a'; x.font = '600 58px "ABC Repro","Helvetica Neue",Helvetica,Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(code, 130, 58)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t }

function build(reframe) {
  const route = ROUTES.find(r => r.id === $('route').value), depMs = Date.parse($('dep').value + ':00Z')
  if (Number.isNaN(depMs)) return
  flight = A.computeFlight({ from: route.from, to: route.to, depMs, kp: $('any').checked ? null : +$('kp').value }); flight.route = route
  fillChance(flight); stale = true

  flightGroup.traverse(o => { o.geometry?.dispose(); if (o.material && o.material !== sightMat) { o.material.map?.dispose(); o.material.dispose() } }); flightGroup.clear()
  const S = flight.samples, curve = new THREE.CatmullRomCurve3(S.filter((_, i) => i % 4 === 0 || i === S.length - 1).map(s => toScene(s.p, PATH_R)))
  const scale = Math.min(1, 1440 / innerWidth) * (flight.km < 2000 ? 0.75 : 1)
  flightGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 200, 0.002 * scale, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3 })))
  const seg = 600, g = new THREE.TubeGeometry(curve, seg, 0.006 * scale, 10); tubeColours = [new Float32Array((seg + 1) * 11 * 3), new Float32Array((seg + 1) * 11 * 3)]
  for (let i = 0; i <= seg; i++) { const s = S[Math.round(i / seg * (S.length - 1))], b = S[Math.max(0, Math.round(i / seg * (S.length - 1)) - 1)], ang = 90 - s.sunAlt
    const q = [pathColour(ang, s.sunAlt < b.sunAlt), pathGrey(ang)]; for (let j = 0; j < 11; j++) for (const m of [0, 1]) tubeColours[m].set(q[m], (i * 11 + j) * 3) }
  g.setAttribute('color', new THREE.BufferAttribute(tubeColours[paper ? 1 : 0].slice(), 3)); tube = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true })); tube.renderOrder = 6; flightGroup.add(tube)

  // One stroke per ~35 km on each side: it points to the aurora, and its length is the chance of seeing it
  // Placed between the calculation points, not on the nearest one: snapping made the gaps uneven
  const n = Math.round(A.clamp(flight.km / 34, 60, 320)), from = [], dir = [], info = []
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n, x = f * (S.length - 1), a = S[Math.floor(x)], b = S[Math.min(Math.floor(x) + 1, S.length - 1)], t = x - Math.floor(x), mix = (u, v) => u + (v - u) * t
    const p = toScene(a.p).lerp(toScene(b.p), t).normalize(), d = toScene(a.dir).lerp(toScene(b.dir), t).normalize()
    for (const [v, k] of [[mix(a.pole, b.pole), 1], [mix(a.equator, b.equator), -1]]) if (v > 0.004) { from.push(p.x, p.y, p.z); dir.push(d.x * k, d.y * k, d.z * k); info.push(v, f, Math.abs(mix(a.starboard, b.starboard))) } }
  const q = quad(); q.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(from), 3)); q.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(dir), 3)); q.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(info), 3)); q.instanceCount = info.length / 3; sightUniforms.uGap.value = PATH_GAP * scale
  sight = new THREE.Mesh(q, sightMat); sight.name = 'strokes'; sight.frustumCulled = false; sight.renderOrder = 5; sight.visible = $('showFlight').checked; flightGroup.add(sight)

  const [a, b] = route.id.split('-'); airports = [[a, S[0]], [b, S.at(-1)]].map(([code, s]) => {
    const p = toScene(s.p, PATH_R), dot = new THREE.Mesh(new THREE.SphereGeometry(0.011 * scale, 16, 16), new THREE.MeshBasicMaterial({ color: paper ? 0x1a1a1a : 0xe0e0e0 }))
    dot.position.copy(p); const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: airportSprite(code, !paper), transparent: true, depthWrite: false, depthTest: false })); sp.scale.set(0.13 * scale, 0.055 * scale, 1)
    const down = new THREE.Vector3(0, -1, 0); down.addScaledVector(p.clone().normalize(), -down.dot(p.clone().normalize())).normalize(); sp.position.copy(p).multiplyScalar(1.004).addScaledVector(down, 0.055 * scale); sp.renderOrder = 7
    flightGroup.add(dot, sp); return { code, dot, sp } })
  if (reframe) frame()
  summary(); setProgress(progress)
}

// Same camera as centerCameraOnFlight in App.jsx
function frame() {
  const S = flight.samples, mid = toScene(S[isPhone ? Math.round(progress * (S.length - 1)) : S.length >> 1].p), r = flight.km >= 2000 ? 3.5 : 2.7 + Math.max(0, flight.km - 1000) / 1000 * 0.6
  const south = new THREE.Vector3(0, -1, 0); south.addScaledVector(mid, -south.dot(mid)).normalize()
  camera.position.copy(mid.multiplyScalar(Math.cos(10 * D2R)).addScaledVector(south, Math.sin(10 * D2R)).normalize().multiplyScalar(r)); camera.lookAt(0, 0, 0); controls.update()
}

const nowMs = () => flight.depMs + progress * flight.durMs
function setProgress(p) {
  progress = p; const S = flight.samples, x = p * (S.length - 1), i = Math.min(Math.floor(x), S.length - 2), t = x - i, ms = nowMs(), ss = A.subsolar(ms)
  sunDir.copy(toScene([Math.cos(ss.lat * D2R) * Math.cos(ss.lon * D2R), Math.cos(ss.lat * D2R) * Math.sin(ss.lon * D2R), Math.sin(ss.lat * D2R)]))
  sunLight.position.copy(sunDir).multiplyScalar(10); night.material.uniforms.sunDeclination.value = ss.lat; shared.uSunMlon.value = A.sunMagLon(ms)
  const pos = toScene(S[i].p).lerp(toScene(S[i + 1].p), t).normalize(), fwd = toScene(S[i + 1].p).sub(toScene(S[i].p)).normalize(), right = fwd.clone().cross(pos).normalize()
  plane.matrix.makeBasis(right, fwd, pos).setPosition(pos.clone().multiplyScalar(2.022)); ovalUniforms.uPlane.value.copy(pos); ovalUniforms.uSeen.value = S[i].dark
  stale = true; sightUniforms.uProgress.value = p; tube.geometry.setDrawRange(0, Math.round(p * 600) * 60)
  const s = S[Math.round(x)]; $('clock').textContent = new Date(ms).toISOString().slice(11, 16) + ' UTC'
  const pc = v => v < 0.005 ? '0%' : v < 0.01 ? '<1%' : Math.round(v * 100) + '%'
  $('nowLeft').textContent = pc(s.left); $('nowRight').textContent = pc(s.right); $('seek').value = p; drawPlot()
}

// ---------------------------------------------------------------- summary and the strip, after the ascaplots of 1957–58
const hhmm = ms => new Date(ms).toISOString().slice(11, 16)
let turn = null
function summary() {
  const S = flight.samples, mx = Math.max(...S.map(s => Math.max(s.left, s.right))), pct = Math.round(flight.chance * 100)
  $('chance').textContent = flight.chance < 0.005 ? '0%' : flight.chance < 0.01 ? '<1%' : pct + '%'
  turn = null
  if (mx < 0.02) { $('advice').textContent = 'No real chance of an aurora on this flight.' } else {
    const good = S.filter(s => Math.max(s.left, s.right) >= mx / 2), L = good.reduce((a, s) => a + s.left, 0), Rr = good.reduce((a, s) => a + s.right, 0)
    // where the better side changes for good
    let bestI = -1, gain = 0; const pre = [0]; S.forEach(s => pre.push(pre.at(-1) + s.left - s.right))
    for (let i = 1; i < S.length; i++) { const v = Math.abs(pre[i] - (pre.at(-1) - pre[i])); if (v > gain) { gain = v; bestI = i } }
    const first = pre[bestI] > 0 ? 'left' : 'right', after = pre.at(-1) - pre[bestI] > 0 ? 'left' : 'right', w = `Best ${hhmm(good[0].ms)}–${hhmm(good.at(-1).ms)} UTC`
    const share = Math.min(Math.abs(pre[bestI]), Math.abs(pre.at(-1) - pre[bestI])) / (L + Rr)
    if (first !== after && share > 0.12) { turn = bestI; $('advice').textContent = `${w}. Look ${first}, then ${after} from ${hhmm(S[bestI].ms)}.` }
    else $('advice').textContent = Math.abs(L - Rr) < 0.15 * (L + Rr) / 2 ? `${w}. Either side is good.` : `${w}. Look ${L > Rr ? 'left' : 'right'}.`
  }
  $('basis').textContent = $('any').checked ? `Any night at this time of year. Oval drawn for a typical night (Kp ${flight.drawnKp.toFixed(1)}).` : `If activity is at Kp ${(+$('kp').value).toFixed(1)}.`
  $('t0').textContent = hhmm(flight.depMs); $('t1').textContent = hhmm(flight.depMs + flight.durMs)
}
function drawPlot() {
  const c = $('plot'), w = c.clientWidth, h = c.clientHeight, dpr = Math.min(devicePixelRatio, 2); if (!w) return
  if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr }
  const x = c.getContext('2d'), S = flight.samples, mid = h / 2, amp = h / 2 - 3, ink = paper ? '20,20,20' : '255,255,255'; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h)
  const step = 3, n = Math.floor(w / step)
  for (let i = 0; i <= n; i++) { const f = i / n, s = S[Math.round(f * (S.length - 1))], a = f <= progress ? 0.95 : 0.42, px = f * (w - 1) + 0.5
    x.fillStyle = `rgba(${ink},${0.5 * a * (0.25 + 0.75 * s.dark)})`; x.fillRect(px - 0.5, mid - 0.5, 1, 1)
    x.fillStyle = `rgba(${ink},${a})`; if (s.left > 0.004) x.fillRect(px - 0.5, mid - 2 - s.left * amp, 1.2, s.left * amp); if (s.right > 0.004) x.fillRect(px - 0.5, mid + 2, 1.2, s.right * amp) }
  if (turn != null) { x.strokeStyle = `rgba(${ink},0.8)`; x.setLineDash([3, 3]); x.beginPath(); const px = turn / (S.length - 1) * (w - 1); x.moveTo(px, 0); x.lineTo(px, h); x.stroke(); x.setLineDash([]) }
  x.fillStyle = `rgb(${ink})`; x.fillRect(progress * (w - 1) - 0.75, 0, 1.5, h)
}

// ---------------------------------------------------------------- modes and controls
function setPaper(on) {
  paper = on; document.body.classList.toggle('paper', on); shared.uPaper.value = on ? 1 : 0
  scene.background.set(on ? '#f5f5f5' : '#2a2d31'); ambient.intensity = on ? 1.8 : 0.3; night.material.uniforms.overlayIntensity.value = on ? 0.55 : 0.65; earthMat.bumpScale = on ? 0 : 7
  if (earthUniforms) earthUniforms.oceanMask.value = on ? noOcean : oceanTex
  on ? glow.material.uniforms.glowColor.value.set(0.5, 0.5, 0.5) : glow.material.uniforms.glowColor.value.set(3, 3.5, 5); glow.material.blending = on ? THREE.NormalBlending : THREE.AdditiveBlending
  setFieldBlending(on)
  plane.material.map = planeTex[on ? 1 : 0]
  if (flight) { tube.geometry.attributes.color.array.set(tubeColours[on ? 1 : 0]); tube.geometry.attributes.color.needsUpdate = true
    airports.forEach(a => { a.dot.material.color.setHex(on ? 0x1a1a1a : 0xe0e0e0); a.sp.material.map.dispose(); a.sp.material.map = airportSprite(a.code, !on) }); drawPlot() }
}
for (const r of ROUTES) $('route').add(new Option(r.name, r.id))
$('dep').value = ROUTES[0].dep
$('route').onchange = () => { $('dep').value = ROUTES.find(r => r.id === $('route').value).dep; progress = 0.42; build(true) }
$('dep').onchange = () => build(false)
const activity = () => { const any = $('any').checked; $('kp').disabled = any; $('kpValue').textContent = any ? '' : (+$('kp').value).toFixed(1); build(false) }
$('any').onchange = $('fixed').onchange = activity
$('kp').oninput = () => { $('fixed').checked = true; activity() }
$('showOval').onchange = e => { oval.visible = e.target.checked }
$('showIso').onchange = e => { iso.visible = e.target.checked }
$('showFlight').onchange = e => { sight.visible = e.target.checked }
$('paper').onchange = e => setPaper(e.target.checked)
$('height').oninput = e => { ovalUniforms.uScale.value = +e.target.value; $('heightValue').textContent = +e.target.value === 1 ? 'true' : '×' + (+e.target.value).toFixed(1) }
let playing = false, last = 0
const setPlaying = on => { playing = on; $('play').setAttribute('aria-label', on ? 'Pause' : 'Play'); $('play').classList.toggle('on', on) }
$('play').onclick = () => { if (progress >= 1) setProgress(0); setPlaying(!playing) }
$('seek').oninput = e => { setPlaying(false); setProgress(+e.target.value) }
addEventListener('keydown', e => { if (e.code === 'Space' && !/INPUT|SELECT|BUTTON|SUMMARY/.test(document.activeElement.tagName)) { e.preventDefault(); $('play').click() } })

function resize() {
  const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix()
  const d = renderer.getPixelRatio(); shared.uPx.value.set(w * d / 2, h * d / 2); shared.uDpr.value = d; if (flight) drawPlot()
}
addEventListener('resize', resize)
function draw() { const c = camera.position.length(); for (const a of airports) a.sp.visible = a.dot.position.dot(camera.position) / c > 4 / c - 0.12
  if (stale) bake()
  showTip(); renderer.render(scene, camera) }
function loop(t) {
  if (!window.__hold) { requestAnimationFrame(loop); const dt = Math.min(0.1, (t - last) / 1000); last = t
    if (playing) { const p = Math.min(1, progress + dt / 24); setProgress(p); if (p >= 1) setPlaying(false) }
    controls.update(); draw() }
}
if (isPhone) $('panel').open = false
progress = 0.42; resize(); build(true); requestAnimationFrame(loop)
window.__study = { THREE, scene, camera, controls, draw, setProgress, setPaper, build, frame, get flight() { return flight }, get ready() { return pendingImages === 0 } }
