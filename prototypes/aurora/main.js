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
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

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
// ...and the way back, at 110 and 300 km: two points on the same line of force
const [, , IM, IL] = A.tables().invShape
const invTex = (() => {
  const d = new Float32Array(IL * IM * 4 * 4), s = A.tables().inv
  for (let i = 0; i < IL * IM * 4; i++) { d[i * 4] = s[i * 3]; d[i * 4 + 1] = s[i * 3 + 2]; d[i * 4 + 2] = -s[i * 3 + 1] }
  return floatTex(d, IL, IM * 4)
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
function fillChance(flight) {
  const kp = flight.drawnKp, k0 = Math.min(Math.floor(kp), 8), tk = kp - k0
  for (const h of [0, 1]) {
    const f = flight.fieldsFor(h === 1).mean, F = A.fluxFields(flight.doy, h === 1), lum = new Float32Array(46 * 48)
    for (let i = 0; i < lum.length; i++) lum[i] = A.pSeen(F[k0][i] * (1 - tk) + F[k0 + 1][i] * tk) / A.SEEN_CEILING
    for (let j = 0; j < CH; j++) for (let i = 0; i < CW; i++) {
      const o = ((h * CH + j) * CW + i) * 4, y = j * 0.25, x = i / 4
      chanceData[o] = smoothSample(f.pole, A.G.nM, A.G.nT, y / A.G.dm, x)
      chanceData[o + 1] = smoothSample(f.equator, A.G.nM, A.G.nT, y / A.G.dm, x)
      chanceData[o + 3] = smoothSample(f.any, A.G.nM, A.G.nT, y / A.G.dm, x)
      chanceData[o + 2] = y < 10 ? 0 : smoothSample(lum, 46, 48, y - 10, x)
    }
  }
  chanceTex.needsUpdate = true
}

const shared = {
  uSun: { value: sunDir }, uSunMlon: { value: 0 }, uFwd: { value: fwdTex }, uInv: { value: invTex }, uChance: { value: chanceTex },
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

// ---------------------------------------------------------------- the oval, after Feldstein's 1966 notation
// Each stroke stands on the real line of force, between its true heights
const ovalUniforms = {
  ...shared, uEq: { value: [] }, uPole: { value: [] }, uDiff: { value: [] }, uHemi: { value: 1 }, uScale: { value: 1.6 }, uTime: { value: 0 }, uHours: { value: 0 },
  uPlane: { value: new THREE.Vector3(0, 1, 0) }, uSeen: { value: 0 }, uAlpha: { value: 1 },
}
const OVAL = `${GLSL}${CHANCE}
  uniform sampler2D uInv; uniform float uEq[7]; uniform float uPole[7]; uniform float uDiff[7]; uniform float uHemi; uniform float uScale;
  uniform float uTime; uniform float uHours; uniform vec3 uPlane; uniform float uSeen; uniform vec2 uPx; uniform float uDpr;
  const float RE = 6371.2;
  float edge(float c[7], float t){ float r = PI / 12.0;
    return 90.0 - (c[0] + c[1] * cos(r * (t + c[4])) + c[2] * cos(r * (2.0 * t + c[5])) + c[3] * cos(r * (3.0 * t + c[6]))); }
  vec3 field(float mlat, float mlon, float level){
    float y = clamp(mlat - 44.0, 0.0, ${IM - 1}.0); int row = int((uHemi > 0.0 ? 0.0 : 2.0) + level) * ${IM};
    return normalize(grid(uInv, vec2(mod(mlon, 360.0) / 3.0, y), ivec2(${IL}, ${IM}), row).xyz); }
  vec3 along(vec3 low, vec3 high, float km){ return normalize(mix(low, high, (km - 110.0) / 190.0)) * 2.0 * (1.0 + uScale * km / RE); }
  // Slow irregularity; whole harmonics only, so it joins up all the way round. Illustrative, not predicted.
  float ripple(float mlon, float arc){ float p = radians(mlon), h = uHours;
    return 0.42 * sin(5.0 * p + arc * 2.1 + 0.5 * h) + 0.33 * sin(11.0 * p - arc * 3.7 - 0.7 * h) + 0.25 * sin(23.0 * p + arc * 5.3 + 1.1 * h); }
  float near(float t, float c, float w){ float d = abs(mod(t - c + 12.0, 24.0) - 12.0); return 1.0 - smoothstep(w * 0.75, w * 1.25, d); }
  // Evening arcs are smooth, night bands folded and rayed, morning arcs rayed, midday only rays
  void forms(float t, out float smoothArc, out float fold, out float noon){ smoothArc = near(t, 17.5, 3.6); fold = near(t, 0.2, 2.8); noon = near(t, 12.0, 2.0); }
  float latitude(float t, float mlon, float arc, float fold){
    float e = edge(uEq, t), p = edge(uPole, t);
    if (arc < 0.0) return mix(e, edge(uDiff, t), -arc);
    float q = radians(mlon), f = 0.5 * sin(q * 26.0 + arc * 1.6 + 0.8 * uHours) + 0.32 * sin(q * 43.0 - arc * 1.1 - 1.1 * uHours) + 0.18 * sin(q * 71.0 + arc * 2.3 + 1.7 * uHours);
    return mix(e, p, arc) + 0.34 * fold * f; }
  float inView(vec3 n){ float d = degrees(acos(clamp(dot(n, uPlane), -1.0, 1.0))); return uSeen * (1.0 - smoothstep(4.0, 12.0, d)); }
  float beyond(vec3 p){ return smoothstep(1.995, 2.005, length(cross(cameraPosition, normalize(p - cameraPosition)))); }    // past the edge of the globe
  void ribbon(vec4 a, vec4 b, float end, float side, float width){
    vec2 pa = a.xy / a.w * uPx, pb = b.xy / b.w * uPx, d = pb - pa; d = length(d) < 1e-4 ? vec2(0.0, 1.0) : normalize(d);
    vec4 c = end < 0.5 ? a : b; c.xy += vec2(-d.y, d.x) * side * width * uDpr / uPx * c.w; gl_Position = c; }`

const ARCS = isPhone ? [0.02, 0.33, 0.66, 1] : [0, 0.22, 0.45, 0.7, 1]
const PER_ARC = isPhone ? 440 : 600, STIPPLE = isPhone ? 2200 : 5200
const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 1, 3, 2]); return g }
const rng = (s => () => { s = (s * 16807) % 2147483647; return s / 2147483647 })(20270115)

const rays = quad()
{
  const n = ARCS.length * PER_ARC + STIPPLE, a = new Float32Array(n * 4); let o = 0
  ARCS.forEach((arc, k) => { for (let i = 0; i < PER_ARC; i++) a.set([(i + 0.5 * (k % 2) + (rng() - 0.5) * 0.3) * 360 / PER_ARC, arc, rng(), rng()], 4 * o++) })
  for (let i = 0; i < STIPPLE; i++) a.set([rng() * 360, -Math.pow(rng(), 1.3) - 1e-4, rng(), rng()], 4 * o++)
  rays.setAttribute('aRay', new THREE.InstancedBufferAttribute(a, 4)); rays.instanceCount = n
}
const rayMat = new THREE.ShaderMaterial({
  uniforms: ovalUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  vertexShader: `${OVAL}
    attribute vec4 aRay; varying float vH; varying float vTop; varying float vBase; varying float vA; varying float vX; varying float vRed; varying float vOut;
    void main(){
      float mlon = aRay.x, arc = aRay.y, t = mltOf(mlon), sm, fold, noon; forms(t, sm, fold, noon);
      float lat = latitude(t, mlon, arc, fold); float bright = chanceAt(uHemi * lat, t).b;
      vec3 lo = field(lat, mlon, 0.0), hi = field(lat, mlon, 1.0);
      float r = ripple(mlon, arc * 3.0), dark = darkness(lo), seen = inView(lo);
      float base = 105.0, top;
      if (arc < 0.0) { top = 112.0 + 22.0 * aRay.z; }                                       // diffuse glow, as stipple
      else {
        float len = 55.0 + 170.0 * bright * (0.45 + 0.55 * aRay.z) * (0.75 + 0.5 * r);       // rays reach from 150 to 300 km
        len = mix(len, 38.0 + 14.0 * bright, sm); base = mix(base, 180.0, noon); top = base + len * mix(1.0, 0.9, noon);
      }
      float a = arc < 0.0 ? 0.55 * smoothstep(0.0, 0.25, bright) * (1.0 + 0.25 * arc) : (0.25 + 0.75 * bright) * mix(clamp(0.72 + 0.75 * r, 0.05, 1.0), 0.6, sm);
      a *= 0.8 + 0.2 * sin(uTime * (0.6 + aRay.w) + aRay.w * 40.0 + radians(mlon) * 60.0);
      a *= mix(0.10, 1.0, dark) * mix(0.42, 1.05, seen);
      vA = a; vTop = top; vBase = base; vH = mix(base, top, position.y); vX = position.x; vRed = noon;
      vec3 w0 = along(lo, hi, base), w1 = along(lo, hi, top); vec4 p0 = projectionMatrix * viewMatrix * vec4(w0, 1.0), p1 = projectionMatrix * viewMatrix * vec4(w1, 1.0);
      if (arc >= 0.0) vA *= clamp(length(p1.xy / p1.w * uPx - p0.xy / p0.w * uPx) / (13.0 * uDpr), 0.3, 1.0);
      vOut = beyond(position.y < 0.5 ? w0 : w1);
      ribbon(p0, p1, position.y, position.x, (arc < 0.0 ? 0.75 : 0.8) + 0.25 * seen + 0.15 * uPaper);
    }`,
  fragmentShader: `precision highp float; varying float vH; varying float vTop; varying float vBase; varying float vA; varying float vX; varying float vRed; varying float vOut; uniform float uPaper; uniform float uAlpha;
    // Colours of the real emissions, from their wavelengths: 557.7 nm oxygen green, 630.0 nm oxygen red above 200 km, 427.8 nm nitrogen at the lower edge
    const vec3 GREEN = vec3(0.70, 1.0, 0.42), RED = vec3(1.0, 0.30, 0.38), VIOLET = vec3(0.68, 0.52, 1.0);
    void main(){
      float u = (vH - vBase) / (vTop - vBase), edge = 1.0 - smoothstep(0.55, 1.0, abs(vX));
      float profile = smoothstep(0.0, 0.05, u) * pow(1.0 - u, 0.9);
      vec3 c = mix(GREEN, RED, max(smoothstep(170.0, 250.0, vH), vRed)); c = mix(c, VIOLET, 0.45 * (1.0 - smoothstep(105.0, 116.0, vH)) * (1.0 - vRed));
      float a = vA * profile * edge * uAlpha; if (a < 0.004) discard;
      gl_FragColor = uPaper > 0.5 ? vec4(vec3(mix(1.0, 0.1, vOut)), min(1.0, a * 1.2)) : vec4(c, a);
    }` })
const lower = quad()       // lower border of each arc: the continuous line of the notation
{
  const N = 720, a = new Float32Array(ARCS.length * N * 3); let o = 0
  for (const arc of ARCS) for (let i = 0; i < N; i++) a.set([i * 360 / N, (i + 1) * 360 / N, arc], 3 * o++)
  lower.setAttribute('aSeg', new THREE.InstancedBufferAttribute(a, 3)); lower.instanceCount = o
}
const lowerMat = new THREE.ShaderMaterial({
  uniforms: ovalUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  vertexShader: `${OVAL}
    attribute vec3 aSeg; varying float vA; varying float vX;
    vec4 place(float mlon, out float a){ float t = mltOf(mlon), sm, fold, noon; forms(t, sm, fold, noon); float lat = latitude(t, mlon, aSeg.z, fold);
      vec3 lo = field(lat, mlon, 0.0), hi = field(lat, mlon, 1.0); float b = chanceAt(uHemi * lat, t).b, r = ripple(mlon, aSeg.z * 3.0);
      a = (0.25 + 0.75 * b) * (1.0 - noon) * mix(clamp(0.72 + 0.75 * r, 0.05, 1.0), clamp(0.9 + 0.5 * r, 0.2, 1.0), sm) * mix(0.10, 1.0, darkness(lo)) * mix(0.36, 0.8, inView(lo));
      return projectionMatrix * viewMatrix * vec4(along(lo, hi, 105.0), 1.0); }
    void main(){ float a0, a1; vec4 p0 = place(aSeg.x, a0), p1 = place(aSeg.y, a1); vA = mix(a0, a1, position.y); vX = position.x; ribbon(p0, p1, position.y, position.x, 0.8); }`,
  fragmentShader: `precision highp float; varying float vA; varying float vX; uniform float uPaper; uniform float uAlpha;
    void main(){ float a = vA * 0.62 * (1.0 - smoothstep(0.5, 1.0, abs(vX))) * uAlpha; if (a < 0.004) discard;
      gl_FragColor = uPaper > 0.5 ? vec4(vec3(1.0), a) : vec4(vec3(0.74, 1.0, 0.52), a); }` })
const oval = new THREE.Group()
for (const hemi of [1, -1]) for (const [g, m] of [[lower, lowerMat], [rays, rayMat]]) {
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 4
  mesh.onBeforeRender = () => { ovalUniforms.uHemi.value = hemi; m.uniformsNeedUpdate = true }
  oval.add(mesh)
}
scene.add(oval)

// ---------------------------------------------------------------- lines of equal chance, after Fritz's isochasms
const LEVELS = [0.01, 0.05, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8]
const gaps = LEVELS.map(() => new THREE.Vector4(0, 0, 0, 2))
const isoMat = new THREE.ShaderMaterial({
  uniforms: { ...shared, uGap: { value: gaps }, uAlpha: { value: 1 } }, transparent: true, depthWrite: false,
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `${GLSL}${CHANCE} uniform sampler2D uFwd; uniform vec4 uGap[${LEVELS.length}]; uniform float uDpr; uniform float uAlpha; varying vec3 vP;
    const float LEVEL[${LEVELS.length}] = float[${LEVELS.length}](${LEVELS.map(l => l.toFixed(3)).join(',')});
    void main(){
      vec3 n = normalize(vP); float lat = degrees(asin(clamp(n.y, -1.0, 1.0))), lon = degrees(atan(-n.z, n.x));
      vec3 m = normalize(grid(uFwd, vec2(mod(lon, 360.0) / 0.75, (lat + 90.0) / 0.75), ivec2(${FW}, ${FH}), 0).xyz);
      float mlat = degrees(asin(clamp(m.z, -1.0, 1.0))), mlon = degrees(atan(m.y, m.x)); vec4 c = chanceAt(mlat, mltOf(mlon)); float dark = darkness(n);
      float v = c.a * dark, a = 0.0;
      vec2 g = vec2(dFdx(v), dFdy(v)); float slope = max(length(g), 1e-5);
      for (int i = 0; i < ${LEVELS.length}; i++) {                             // heavier line = better chance, as Fritz drew it
        float half_ = (0.38 + 0.95 * sqrt(LEVEL[i])) * uDpr, d = abs(v - LEVEL[i]) / slope;
        float line = 1.0 - smoothstep(half_ - 0.5, half_ + 0.7, d);
        if (dot(n, uGap[i].xyz) > uGap[i].w) line = 0.0;
        a = max(a, line * (0.34 + 0.46 * sqrt(LEVEL[i])));
      }
      float s = (c.r - c.g) * dark, sl = max(length(vec2(dFdx(s), dFdy(s))), 1e-5);   // dashed: aurora equally likely to north and south
      float step_ = degrees(length(vec2(length(dFdx(n)), length(dFdy(n))))); float dash = smoothstep(0.42, 0.5, abs(fract(mlon / 3.0) - 0.5) * 2.0) * smoothstep(0.008, 0.02, sl / step_);   // only where the balance really turns
      a = max(a, (1.0 - smoothstep(0.7 * uDpr - 0.4, 0.7 * uDpr + 0.7, abs(s) / sl)) * dash * smoothstep(0.03, 0.1, v) * 0.85);
      a *= uAlpha; if (a < 0.004) discard; gl_FragColor = vec4(vec3(uPaper > 0.5 ? 1.0 : 0.96), a);
    }` })
const iso = new THREE.Group(), isoMesh = new THREE.Mesh(new THREE.SphereGeometry(2.0055, 192, 128), isoMat)
isoMesh.renderOrder = 2; iso.add(isoMesh); scene.add(iso)

const textTex = (text, colour, weight = 500) => { const c = document.createElement('canvas'); c.width = 192; c.height = 80; const x = c.getContext('2d')
  x.font = `${weight} 54px "ABC Repro","Helvetica Neue",Helvetica,Arial,sans-serif`; x.fillStyle = colour; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 96, 43)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t }
const isoLabels = LEVELS.map(l => { const t = `${Math.round(l * 100)}%`
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.048), new THREE.MeshBasicMaterial({ map: textTex(t, '#f4f4f4'), transparent: true, depthWrite: false, side: THREE.DoubleSide }))
  m.userData.maps = [m.material.map, textTex(t, '#111111')]; m.renderOrder = 3; m.visible = false; iso.add(m); return m })

// Labels sit along one magnetic meridian, chosen where the lines are in view and clear of the flight
const MERIDIANS = [1, -1].flatMap(s => Array.from({ length: 72 }, (_, i) => ({ s, mlon: i * 5, pts: Array.from({ length: 73 }, (_, j) => A.fromMag(s * (44.5 + j * 0.6), i * 5)) })))
let meridian = null, labelClock = 0
function crossings(m, fields, ss, sunMlon) {
  const f = fields(m.s < 0).mean, mlt = A.mltOf(m.mlon, sunMlon), found = []; let prev = 0, lev = 0
  for (let j = 0; j < m.pts.length && lev < LEVELS.length; j++) {
    const ll = A.latLonOf(m.pts[j]), am = 44.5 + j * 0.6
    const v = A.darkness(A.sunAltitude(ll.lat, ll.lon, ss)) * A.sampleField(f.any, am, mlt)
    while (lev < LEVELS.length && v >= LEVELS[lev]) { if (j > 0 && v > prev) found.push({ lev, am: am - 0.6 * (v - LEVELS[lev]) / (v - prev) }); lev++ }
    prev = v
  }
  return found
}
function placeLabels(ms, force) {
  const ss = A.subsolar(ms), sm = A.sunMagLon(ms), cam = camera.position.clone().normalize(), now = performance.now()
  if (force || now - labelClock > 400) {
    labelClock = now; let best = null, top = -1e9, current = -1e9
    const path = flight.samples.filter((_, i) => i % 12 === 0).map(s => toScene(s.p))
    for (const m of MERIDIANS) {
      const mid = toScene(m.pts[24]); if (mid.dot(cam) < 0.62) continue
      const x = crossings(m, flight.fieldsFor, ss, sm); if (x.length < 2) continue
      let score = 0, before = null; for (const c of x) { const p = toScene(A.fromMag(m.s * c.am, m.mlon)), v = p.dot(cam), y = p.clone().multiplyScalar(2).project(camera).y; if (v < 0.76) { score -= 0.5; continue }
        const clear = Math.min(...path.map(q => q.angleTo(p))) / D2R, room = before ? before.angleTo(p) / D2R : 2; before = p     // facing the viewer, clear of the flight, with space around it
        score += 0.4 + 5 * (v - 0.76) - (clear < 3.5 ? 1.2 : 0) - (room < 1.7 ? 1 : 0) - (y < -0.5 || y > 0.9 ? 1 : 0) }
      if (m === meridian) current = score; if (score > top) { top = score; best = m } }
    if (force || !meridian || top > current + 1.2) meridian = best
  }
  isoLabels.forEach((l, i) => { l.visible = false; gaps[i].w = 2 })
  if (!meridian) return
  const x = crossings(meridian, flight.fieldsFor, ss, sm); let last = null
  for (const c of x) {
    const p = toScene(A.fromMag(meridian.s * c.am, meridian.mlon)); if (p.dot(cam) < 0.7) continue
    if ((last && last.angleTo(p) < 1.55 * D2R) || p.angleTo(ovalUniforms.uPlane.value) < 3 * D2R) continue
    last = p.clone(); const l = isoLabels[c.lev], n = p.clone()
    let east = toScene(A.fromMag(meridian.s * c.am, meridian.mlon + 1)).sub(toScene(A.fromMag(meridian.s * c.am, meridian.mlon - 1))).normalize(), up = n.clone().cross(east).normalize()
    if (up.dot(camera.up.clone().applyQuaternion(camera.quaternion)) < 0) { east.negate(); up.negate() }
    l.matrixAutoUpdate = false; l.matrix.makeBasis(east, up, n).setPosition(p.clone().multiplyScalar(2.012)); l.visible = true
    gaps[c.lev].set(p.x, p.y, p.z, Math.cos((c.lev < 2 ? 1.25 : 1.45) * D2R))
  }
}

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

const sightUniforms = { ...shared, uProgress: { value: 0 }, uAlpha: { value: 1 } }
const sightMat = new THREE.ShaderMaterial({
  uniforms: sightUniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: `${GLSL} attribute vec3 aFrom; attribute vec3 aDir; attribute vec2 aInfo; uniform vec2 uPx; uniform float uDpr; varying float vU; varying float vX; varying float vF; varying float vC;
    void main(){ float len = aInfo.x * 0.3; vec3 q = normalize(aFrom + aDir * len / 2.0);
      vec4 a = projectionMatrix * viewMatrix * vec4(aFrom * 2.012, 1.0), b = projectionMatrix * viewMatrix * vec4(q * 2.018, 1.0);
      vec2 d = b.xy / b.w * uPx - a.xy / a.w * uPx; d = length(d) < 1e-4 ? vec2(0.0, 1.0) : normalize(d);
      vec4 c = position.y < 0.5 ? a : b; c.xy += vec2(-d.y, d.x) * position.x * 0.8 * uDpr / uPx * c.w; gl_Position = c;
      vU = position.y; vX = position.x; vF = aInfo.y; vC = aInfo.x; }`,
  fragmentShader: `precision highp float; uniform float uPaper; uniform float uProgress; uniform float uAlpha; varying float vU; varying float vX; varying float vF; varying float vC;
    void main(){ float a = (1.0 - smoothstep(0.5, 1.0, abs(vX))) * (1.0 - 0.55 * vU) * (vF <= uProgress ? 0.82 : 0.3) * smoothstep(0.004, 0.03, vC) * uAlpha; if (a < 0.004) discard;
      gl_FragColor = vec4(vec3(1.0), a); }` })

let flight = null, progress = 0, paper = false, tube = null, tubeColours = null, sight = null, airports = []
const airportSprite = (code, dark) => { const c = document.createElement('canvas'); c.width = 260; c.height = 110; const x = c.getContext('2d')
  x.fillStyle = dark ? '#0c0c0c' : '#f0f0f0'; x.beginPath(); x.roundRect(0, 0, 260, 110, 55); x.fill(); x.fillStyle = dark ? '#fff' : '#1a1a1a'; x.font = '600 58px "ABC Repro","Helvetica Neue",Helvetica,Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(code, 130, 58)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t }

function build(reframe) {
  const route = ROUTES.find(r => r.id === $('route').value), depMs = Date.parse($('dep').value + ':00Z')
  if (Number.isNaN(depMs)) return
  flight = A.computeFlight({ from: route.from, to: route.to, depMs, kp: $('any').checked ? null : +$('kp').value }); flight.route = route
  fillChance(flight)
  const c = A.ovalCoefficients(flight.drawnKp); ovalUniforms.uEq.value = c.eq; ovalUniforms.uPole.value = c.pole; ovalUniforms.uDiff.value = c.diff

  flightGroup.traverse(o => { o.geometry?.dispose(); if (o.material && o.material !== sightMat) { o.material.map?.dispose(); o.material.dispose() } }); flightGroup.clear()
  const S = flight.samples, curve = new THREE.CatmullRomCurve3(S.filter((_, i) => i % 4 === 0 || i === S.length - 1).map(s => toScene(s.p, PATH_R)))
  const scale = Math.min(1, 1440 / innerWidth) * (flight.km < 2000 ? 0.75 : 1)
  flightGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 200, 0.002 * scale, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3 })))
  const seg = 600, g = new THREE.TubeGeometry(curve, seg, 0.006 * scale, 10); tubeColours = [new Float32Array((seg + 1) * 11 * 3), new Float32Array((seg + 1) * 11 * 3)]
  for (let i = 0; i <= seg; i++) { const s = S[Math.round(i / seg * (S.length - 1))], b = S[Math.max(0, Math.round(i / seg * (S.length - 1)) - 1)], ang = 90 - s.sunAlt
    const q = [pathColour(ang, s.sunAlt < b.sunAlt), pathGrey(ang)]; for (let j = 0; j < 11; j++) for (const m of [0, 1]) tubeColours[m].set(q[m], (i * 11 + j) * 3) }
  g.setAttribute('color', new THREE.BufferAttribute(tubeColours[paper ? 1 : 0].slice(), 3)); tube = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true })); tube.renderOrder = 6; flightGroup.add(tube)

  // One stroke per ~35 km on each side: it points to the aurora, and its length is the chance of seeing it
  const n = Math.round(A.clamp(flight.km / 34, 60, 320)), from = [], dir = [], info = []
  for (let i = 0; i < n; i++) { const f = (i + 0.5) / n, s = S[Math.round(f * (S.length - 1))], p = toScene(s.p), d = toScene(s.dir)
    for (const [v, k] of [[s.pole, 1], [s.equator, -1]]) if (v > 0.004) { from.push(p.x, p.y, p.z); dir.push(d.x * k, d.y * k, d.z * k); info.push(v, f) } }
  const q = quad(); q.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(from), 3)); q.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(dir), 3)); q.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(info), 2)); q.instanceCount = info.length / 2
  sight = new THREE.Mesh(q, sightMat); sight.frustumCulled = false; sight.renderOrder = 5; sight.visible = $('showFlight').checked; flightGroup.add(sight)

  const [a, b] = route.id.split('-'); airports = [[a, S[0]], [b, S.at(-1)]].map(([code, s]) => {
    const p = toScene(s.p, PATH_R), dot = new THREE.Mesh(new THREE.SphereGeometry(0.011 * scale, 16, 16), new THREE.MeshBasicMaterial({ color: paper ? 0x1a1a1a : 0xe0e0e0 }))
    dot.position.copy(p); const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: airportSprite(code, !paper), transparent: true, depthWrite: false, depthTest: false })); sp.scale.set(0.13 * scale, 0.055 * scale, 1)
    const down = new THREE.Vector3(0, -1, 0); down.addScaledVector(p.clone().normalize(), -down.dot(p.clone().normalize())).normalize(); sp.position.copy(p).multiplyScalar(1.004).addScaledVector(down, 0.055 * scale); sp.renderOrder = 7
    flightGroup.add(dot, sp); return { code, dot, sp } })
  if (reframe) frame()
  summary(); setProgress(progress); meridian = null; placeLabels(nowMs(), true)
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
  sunLight.position.copy(sunDir).multiplyScalar(10); night.material.uniforms.sunDeclination.value = ss.lat; shared.uSunMlon.value = A.sunMagLon(ms); ovalUniforms.uHours.value = (ms - flight.depMs) / 3.6e6
  const pos = toScene(S[i].p).lerp(toScene(S[i + 1].p), t).normalize(), fwd = toScene(S[i + 1].p).sub(toScene(S[i].p)).normalize(), right = fwd.clone().cross(pos).normalize()
  plane.matrix.makeBasis(right, fwd, pos).setPosition(pos.clone().multiplyScalar(2.022)); ovalUniforms.uPlane.value.copy(pos); ovalUniforms.uSeen.value = S[i].dark
  sightUniforms.uProgress.value = p; tube.geometry.setDrawRange(0, Math.round(p * 600) * 60)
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
  for (const m of [rayMat, lowerMat]) m.blending = on ? THREE.NormalBlending : THREE.AdditiveBlending
  plane.material.map = planeTex[on ? 1 : 0]; isoLabels.forEach(l => { l.material.map = l.userData.maps[0] })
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
function draw(t = performance.now()) { const c = camera.position.length(); for (const a of airports) a.sp.visible = a.dot.position.dot(camera.position) / c > 4 / c - 0.12
  ovalUniforms.uTime.value = calm ? 0 : t / 1000; if (iso.visible) placeLabels(nowMs()); renderer.render(scene, camera) }
function loop(t) {
  if (!window.__hold) { requestAnimationFrame(loop); const dt = Math.min(0.1, (t - last) / 1000); last = t
    if (playing) { const p = Math.min(1, progress + dt / 24); setProgress(p); if (p >= 1) setPlaying(false) }
    controls.update(); draw(t) }
}
if (isPhone) $('panel').open = false
progress = 0.42; resize(); build(true); requestAnimationFrame(loop)
window.__study = { THREE, camera, controls, draw, setProgress, setPaper, build, frame, get flight() { return flight }, get ready() { return pendingImages === 0 } }
