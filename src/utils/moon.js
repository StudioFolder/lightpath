import * as THREE from 'three'
import { ICE_COVER } from './ice.js'

// The moon of the flights: where it really is, with its real phase, drawn as simply as the globe. Two
// greys for its seas and land (from NASA's map, see scripts/build-moon.py), a soft dusk and a dark side
// that can be seen. It is five times larger than life, or it would be a dot.
// Beside the plane, near the edge of the globe, it is seen through the air, which turns it orange and
// flattens it a little. Everywhere else it is a true circle.
// Its light is a reflection on the sea, here, and shows on the slopes of mountains, in relief.js. It
// doesn't change the colours of the night.

const SIZE = 1.3 * Math.PI / 180        // half its width in the sky; the real one is 0.26°
const ROOM = 1.3                        // half the square it is drawn in, in the same measure

// ---------- where it is ----------

const RAD = Math.PI / 180
const TILT = 23.4397 * RAD
const toEquator = (longitude, latitude) => [
  Math.atan2(Math.sin(longitude) * Math.cos(TILT) - Math.tan(latitude) * Math.sin(TILT), Math.cos(longitude)),
  Math.asin(Math.sin(latitude) * Math.cos(TILT) + Math.cos(latitude) * Math.sin(TILT) * Math.sin(longitude)),
]
const inScene = (longitude, latitude, out) => out.set(Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), -Math.cos(latitude) * Math.sin(longitude))

/**
 * The direction of the moon from the globe, in the scene, with the same formulas as suncalc (which
 * only gives it for a place on the ground).
 * @param {number} ms
 * @param {THREE.Vector3} direction - filled in
 * @param {THREE.Vector3} [north] - filled in: towards the moon's north, close to that of the ecliptic
 */
export function moonAt(ms, direction, north) {
  const days = ms / 86_400_000 - 10957.5      // since noon on 1 January 2000
  const L = RAD * (218.316 + 13.176396 * days), M = RAD * (134.963 + 13.064993 * days), F = RAD * (93.272 + 13.229350 * days)
  const [right, up] = toEquator(L + RAD * 6.289 * Math.sin(M), RAD * 5.128 * Math.sin(F))
  const turned = RAD * (280.16 + 360.9856235 * days)      // the globe, since then
  inScene(right - turned, up, direction)
  if (north) inScene(-Math.PI / 2 - turned, Math.PI / 2 - TILT, north)
  return direction
}

// ---------- what it looks like ----------

const DISC_VERTEX = `
  uniform vec3 uMoon; uniform vec3 uNorth;
  varying vec3 vRay; varying vec3 vUp; varying vec3 vRight; varying vec2 vAt;
  void main() {
    vUp = normalize(uNorth - uMoon * dot(uNorth, uMoon));
    vRight = cross(uMoon, vUp);
    vAt = position.xy * ${ROOM.toFixed(1)};
    // A circle on the screen, not in the sky: a wide lens would stretch it near the edges of the picture
    mat3 turn = mat3(viewMatrix);
    vec3 moon = turn * uMoon, up = turn * vUp;
    vec2 upwards = normalize(up.xy * moon.z - moon.xy * up.z) * -1.0;
    vec3 ray = vec3(moon.xy / -moon.z + mat2(upwards.y, -upwards.x, upwards) * vAt * ${SIZE.toFixed(5)}, -1.0);
    vRay = ray * turn;
    gl_Position = moon.z < -0.05 ? projectionMatrix * vec4(ray * 100.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }
`
const DISC_FRAGMENT = `
  uniform vec3 uMoon; uniform vec3 uSun; uniform float uShown; uniform float uPaper; uniform float uAir; uniform sampler2D uFace;
  varying vec3 vRay; varying vec3 vUp; varying vec3 vRight; varying vec2 vAt;
  void main() {
    // How high above the ground the line of sight passes
    vec3 o = cameraPosition, d = normalize(vRay);
    float along = dot(o, d);
    vec3 closest = o - d * min(along, 0.0);
    float height = length(closest) - 2.0, edge = max(fwidth(height), 0.00005);
    float clear = smoothstep(-0.5 * edge, 0.5 * edge, height) * uShown;

    // The air bends the light more the lower it passes: what is seen there is really further down
    float air = exp(-max(height, 0.0) / 0.018) * uAir;
    vec3 down = normalize(closest) * air * 0.2;
    vec2 at = vAt - vec2(dot(down, vRight), dot(down, vUp));
    float r = length(at), soft = max(fwidth(r), 0.001);
    float disc = (1.0 - smoothstep(1.0 - soft, 1.0 + 0.5 * soft, r)) * clear;
    if (disc <= 0.0) discard;

    vec2 on = at / max(1.0, r * 1.002);
    float sun = dot(vRight * on.x + vUp * on.y - uMoon * sqrt(max(0.0, 1.0 - dot(on, on))), uSun);
    if (uPaper > 0.5) {      // drawn in ink: the lit part white, the rest black
      float white = smoothstep(-0.5 * soft, 0.5 * soft, sun);
      gl_FragColor = vec4(vec3(mix(0.1, 1.0, white * (1.0 - smoothstep(0.93 - soft, 0.93, r)))), 1.0) * disc;
      return;
    }

    // The seas and the land, with the small shapes left out: the map is read blurred, then cut in two
    float land = smoothstep(0.62, 0.72, texture2DLodEXT(uFace, on * 0.498 + 0.5, max(2.4, log2(soft * 128.0))).r);
    vec3 day = mix(vec3(0.590, 0.595, 0.610), vec3(0.850, 0.855, 0.870), land);
    vec3 night = mix(vec3(0.085, 0.088, 0.094), vec3(0.108, 0.111, 0.118), land);
    vec3 through = exp(-air * vec3(0.35, 1.15, 2.7));      // what the air lets pass: low down, only orange
    gl_FragColor = vec4(mix(night, day, smoothstep(-0.10, 0.36, sun)) * through, 1.0) * disc;
  }
`

// ---------- its light on the sea ----------

const SEA_VERTEX = `
  varying vec3 vPlace; varying vec2 vMap;
  void main() { vPlace = position; vMap = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const SEA_FRAGMENT = `${ICE_COVER}
  uniform vec3 uMoon; uniform vec3 uSun; uniform float uLight; uniform float uTime; uniform sampler2D uOcean;
  varying vec3 vPlace; varying vec2 vMap;

  // Points of light on the waves, about size across, each with a rhythm of its own: more of them, and brighter, for a higher chance
  float glitter(float size, float chance) {
    vec3 at = mat3(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60) * vPlace / size;
    at += 1.3 * sin(at.yzx * 0.43) + 0.7 * sin(at.zxy * 1.19);      // turned and bent, so that no rows show
    vec3 cell = floor(at);
    vec3 r = fract(cell * vec3(0.1031, 0.1030, 0.0973));
    r += dot(r, r.yxz + 33.33);
    r = fract((r.xxy + r.yxx) * r.zyx);
    float beat = 0.5 + 0.5 * sin(6.2832 * (r.x + uTime * (0.25 + 0.5 * r.y)));
    float dotted = 1.0 - smoothstep(0.08, 0.42, length(at - cell - 0.5 - (fract(r * 37.0) - 0.5) * 0.5));
    return dotted * smoothstep(1.0 - chance, 1.12 - chance, r.z * (0.72 + 0.28 * beat));
  }
  void main() {
    vec3 n = normalize(vPlace), v = normalize(cameraPosition - vPlace);
    float up = dot(n, uMoon), night = smoothstep(-0.03, -0.24, dot(n, uSun));
    float shown = uLight * night * smoothstep(-0.03, 0.06, up);
    if (shown <= 0.002) discard;
    // Waves lean every way, most of them a little: the mirror image of the moon spreads into a path
    vec3 h = normalize(v + uMoon);
    float c = max(dot(n, h), 0.001), lean = (1.0 - c * c) / (c * c);
    float mirror = 0.05 + 0.95 * pow(1.0 - max(dot(v, h), 0.0), 4.0);
    float smoothPath = 0.34 * exp(-lean / 0.004) + 0.20 * exp(-lean / 0.018);
    float chance = min(0.85, 0.75 * exp(-lean / 0.010) + 0.38 * exp(-lean / 0.045));
    // Always a few pixels wide: from far away, points of twice the size take over
    float level = log2(max(0.0008, 2.6 * sqrt(length(dFdx(vPlace)) * length(dFdy(vPlace))))), whole = floor(level), part = level - whole;
    float points = mix(glitter(exp2(whole), chance), glitter(exp2(whole + 1.0), chance), part);
    float path = (smoothPath + 1.25 * points * (0.35 + chance)) * mix(0.6, 1.0, mirror);
    vec3 colour = mix(vec3(1.0, 0.55, 0.22), vec3(0.84, 0.90, 1.0), smoothstep(-0.02, 0.30, up));
    float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
    float light = path * texture2D(uOcean, vMap).r * (1.0 - iceCover(n, vMap)) * shown;
    gl_FragColor = vec4(colour * light + grain * step(0.004, light), 1.0);
  }
`

/**
 * @param {THREE.Texture} oceanMask - white where there is sea
 * @param {(texture: THREE.Texture) => void} loadTexture - sends one to the graphics card before it is needed
 * @param {object} iceUniforms - of createIce: the moon doesn't glitter on ice
 */
export function createMoon(oceanMask, loadTexture, iceUniforms) {
  const direction = new THREE.Vector3(1, 0, 0), north = new THREE.Vector3(0, 1, 0), sun = new THREE.Vector3(-1, 0, 0)
  const face = new THREE.TextureLoader().load('/moon.webp', loadTexture)      // only the brightness, in red, is used
  face.anisotropy = 4
  const group = new THREE.Group()
  group.name = 'moon'

  const disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uMoon: { value: direction }, uNorth: { value: north }, uSun: { value: sun }, uShown: { value: 0 }, uPaper: { value: 0 }, uAir: { value: 1 }, uFace: { value: face } },
    vertexShader: DISC_VERTEX, fragmentShader: DISC_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }))
  disc.renderOrder = -1.8      // behind the air and the aurora

  const sea = new THREE.Mesh(new THREE.SphereGeometry(2.0035, 128, 96), new THREE.ShaderMaterial({
    uniforms: { uMoon: { value: direction }, uSun: { value: sun }, uLight: { value: 0 }, uTime: { value: 0 }, uOcean: { value: oceanMask }, ...iceUniforms },
    vertexShader: SEA_VERTEX, fragmentShader: SEA_FRAGMENT,
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
  }))
  sea.renderOrder = -1.7       // over the shade of the night

  for (const mesh of [disc, sea]) { mesh.frustumCulled = false; group.add(mesh) }

  return {
    group,
    direction,
    /** From 0 to 1: how much light it gives now. */
    light: 0,

    /**
     * @param {number} ms - the moment
     * @param {THREE.Vector3} sunDirection
     * @param {number} shown - 0 to 1
     * @param {number} closeness - 0 when the whole globe is seen: less light then, to tell day from night at a glance, and no air in front of the moon
     * @param {boolean} isPaper - drawn in ink, and no light
     * @param {number} moves - ms since the last update for the water to move, 0 while the picture stands still
     */
    update(ms, sunDirection, shown, closeness, isPaper, moves) {
      group.visible = shown > 0
      this.light = 0
      if (!group.visible) return
      moonAt(ms, direction, north)
      sun.copy(sunDirection)
      const fullness = (1 - direction.dot(sun)) / 2
      this.light = isPaper ? 0 : shown * fullness ** 0.8 * (0.35 + 0.65 * closeness)
      disc.material.uniforms.uShown.value = shown
      disc.material.uniforms.uPaper.value = isPaper ? 1 : 0
      disc.material.uniforms.uAir.value = isPaper ? 0 : closeness
      sea.material.uniforms.uLight.value = this.light
      sea.material.uniforms.uTime.value = (sea.material.uniforms.uTime.value + moves / 1000) % 1000
      sea.visible = this.light > 0
    },

    dispose() {
      group.removeFromParent()
      face.dispose()
      for (const mesh of [disc, sea]) { mesh.geometry.dispose(); mesh.material.dispose() }
    },
  }
}
