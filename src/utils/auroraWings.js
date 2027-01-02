import * as THREE from 'three'
import { AURORA_GLSL, auroraBlending } from './auroraOval.js'
import { SPOTLIGHT, createSpotlight } from './spotlight.js'

// Where to look for the aurora along the flight: one stroke about every 35 km on each side of the path.
// It points to the aurora; its length and brightness are the chance of seeing it, and its tilt is how high above
// the horizon to look, at half its true value: aurora near enough to see stands some 35° up, too steep to read.
// So the strokes stand up from the path like wings.
// Used by the app and by prototypes/aurora, so the two always look the same.

const D2R = Math.PI / 180
const PATH_RADIUS = 2.01
const SPACING_KM = 34
const GAP = 0.02             // clear space between the middle of the path and the first ink
const LENGTH = 0.18          // of a stroke at 100% chance; the globe's radius is 2
const MIN_CHANCE = 0.004
const TILT = 0.5             // of the true angle above the horizon
const LEAST_TURN = 30        // degrees between a stroke and the path, at least: about as far forward as a side window shows

const VERTEX = `
  attribute vec3 aFrom;      // point on the path, as a direction from the centre of the Earth
  attribute vec3 aDirection; // along the ground, towards the aurora, or as near to that as stands clear of the path
  attribute vec4 aStroke;    // chance, place along the path (0 to 1), how squarely it leaves the path, tilt
  uniform float uGap; uniform float uLength; uniform float uTilt;
  uniform vec2 uHalfSize; uniform float uPixelRatio;
  varying float vAlong; varying float vAcross; varying float vHalf; varying float vPlace; varying float vChance;

  void main() {
    float tilt = aStroke.w * uTilt, gap = uGap / max(aStroke.z, 0.35);
    vec3 wing = aDirection * cos(tilt) + aFrom * sin(tilt);
    vec3 start = aFrom * ${PATH_RADIUS} + wing * gap;
    vec4 a = projectionMatrix * modelViewMatrix * vec4(start, 1.0);
    vec4 b = projectionMatrix * modelViewMatrix * vec4(start + wing * aStroke.x * uLength, 1.0);

    // A thin rectangle with the same width on screen everywhere, and a pixel of margin for its soft edges
    vec2 d = b.xy / b.w * uHalfSize - a.xy / a.w * uHalfSize;
    d = length(d) < 1e-4 ? vec2(0.0, 1.0) : normalize(d);
    vHalf = 0.55 * uPixelRatio;
    vec4 corner = position.y < 0.5 ? a : b;
    corner.xy += vec2(-d.y, d.x) * position.x * (vHalf + 1.0) / uHalfSize * corner.w;
    gl_Position = corner;

    vAlong = position.y; vAcross = position.x * (vHalf + 1.0); vPlace = aStroke.y; vChance = aStroke.x;
  }
`
const FRAGMENT = `
  precision highp float;
  ${AURORA_GLSL}
  ${SPOTLIGHT}
  uniform float uPaper; uniform float uProgress; uniform float uOpacity;
  varying float vAlong; varying float vAcross; varying float vHalf; varying float vPlace; varying float vChance;

  void main() {
    float a = (1.0 - smoothstep(vHalf - 0.6, vHalf + 0.7, abs(vAcross))) * (1.0 - 0.55 * vAlong) * 0.98 * uOpacity;
    // Nothing ahead of the plane; each stroke fades in once it has passed
    a *= smoothstep(0.0, 1.0, (uProgress - vPlace) / max(1e-4, min(0.04, 1.0 - vPlace)));
    // The oval's own light, as strong as the chance; doubled because the gaps take half of it away
    a *= glow(vChance * 2.0) * dimmed(vPlace) * (1.0 + 0.5 * uLit * spotlight(vPlace));
    if (a < 0.004) discard;
    gl_FragColor = uPaper > 0.5 ? vec4(vec3(a), a) : vec4(GREEN * a, 0.0);
  }
`

// Geographic unit vector to the scene's axes (Y up, negative X at 0° longitude, as in latLonToVector3)
const toScene = ([x, y, z]) => new THREE.Vector3(x, z, -y)

/**
 * @param {Array}  samples - from Aurora.seeAlong, evenly spaced along the path
 * @param {number} km      - length of the path
 * @param {object} [spot]  - uniforms of createSpotlight, shared with the path
 * @param {number} scale   - for short flights and wide screens, like every other element along the path
 */
export function createAuroraWings({ samples, km, scale = 1, spot = createSpotlight() }) {
  const count = Math.round(Math.min(Math.max(km / SPACING_KM, 60), 320))
  const from = [], direction = [], stroke = []

  for (let i = 0; i < count; i++) {
    // Between the calculation points, not on the nearest one: snapping made the spacing uneven
    const place = (i + 0.5) / count, x = place * (samples.length - 1)
    const a = samples[Math.floor(x)], b = samples[Math.min(Math.floor(x) + 1, samples.length - 1)], t = x - Math.floor(x)
    const between = (name) => a[name] + (b[name] - a[name]) * t
    const point = toScene(a.p).lerp(toScene(b.p), t).normalize()
    const towardsPole = toScene(a.dir).lerp(toScene(b.dir), t).normalize()
    // Which way the plane is heading here, and what is to its right
    const before = samples[Math.max(Math.floor(x) - 1, 0)], after = samples[Math.min(Math.floor(x) + 2, samples.length - 1)]
    const heading = toScene(after.p).sub(toScene(before.p))
    heading.addScaledVector(point, -heading.dot(point)).normalize()
    const starboard = new THREE.Vector3().crossVectors(heading, point)

    for (const [side, sign] of [['pole', 1], ['equator', -1]]) {
      const chance = between(side)
      if (chance < MIN_CHANCE) continue
      // On a flight towards the pole the aurora is ahead, and a stroke pointing to it would hide in the path:
      // it is turned out from the path, to the side the aurora is on, swinging over where that side changes
      const way = towardsPole.clone().multiplyScalar(sign), least = Math.sin(LEAST_TURN * D2R)
      let across = way.dot(starboard)
      if (Math.abs(across) < least) {
        const along = Math.sign(way.dot(heading)) || 1
        across = Math.min(Math.max(across / 0.06, -1), 1) * least
        way.copy(heading).multiplyScalar(along * Math.sqrt(1 - across * across)).addScaledVector(starboard, across)
      }
      from.push(point.x, point.y, point.z)
      direction.push(way.x, way.y, way.z)
      stroke.push(chance, place, Math.abs(across), between(`${side}Angle`) * TILT * D2R)
    }
  }

  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3))
  geometry.setIndex([0, 1, 2, 1, 3, 2])
  geometry.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(from), 3))
  geometry.setAttribute('aDirection', new THREE.InstancedBufferAttribute(new Float32Array(direction), 3))
  geometry.setAttribute('aStroke', new THREE.InstancedBufferAttribute(new Float32Array(stroke), 4))
  geometry.instanceCount = stroke.length / 4

  const uniforms = {
    uGap: { value: GAP * scale },
    uLength: { value: LENGTH * scale },
    uTilt: { value: 1 },             // times the tilt above, for studies
    uHalfSize: { value: new THREE.Vector2(1, 1) },
    uPixelRatio: { value: 1 },
    uProgress: { value: 0 },
    uPaper: { value: 0 },
    uOpacity: { value: 1 },
    ...spot,
  }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true, ...auroraBlending(false),
  })

  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'aurora-wings'
  mesh.frustumCulled = false
  mesh.visible = geometry.instanceCount > 0
  // The width of the strokes depends on the size of the picture, which is larger for the share image
  mesh.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(uniforms.uHalfSize.value).multiplyScalar(0.5)
    uniforms.uPixelRatio.value = uniforms.uHalfSize.value.y * 2 / window.innerHeight
  }

  return {
    mesh,
    uniforms,
    /** How far along the path the plane is, 0 to 1. */
    setProgress(progress) { uniforms.uProgress.value = progress },
    setOpacity(opacity) { uniforms.uOpacity.value = opacity },
    setPaper(isPaper) {
      uniforms.uPaper.value = isPaper ? 1 : 0
      Object.assign(material, auroraBlending(isPaper))
    },
    dispose() { geometry.dispose(); material.dispose() },
  }
}
