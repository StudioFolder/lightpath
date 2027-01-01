import * as THREE from 'three'

// Ice on the globe: the sea ice of an average year (2016–2025), by day, and glaciers and ice shelves,
// which are always there. It is added to the globe's own material, so it gets the same sun, night,
// aurora and lines as the rest.
//
// What is measured: where the sea ice is, and how much of the sea it covers. The floes it is drawn with
// are not, but together they cover the measured share of the sea (within 2%), and seen from too far they
// blend into it. The files are made by scripts/build-sea-ice.py and scripts/build-land-ice.py.

const MAPS = 73, FIRST_DAY = 2, STEP = 5      // one map every 5 days, from 3 January
const CELL = 25000                            // metres
const NORTH = { width: 304, height: 448, left: -3850000, top: 5850000 }
const SOUTH = { width: 316, height: 332, left: -3950000, top: 4350000 }
const EDGE = '0.15'                           // with less ice than this, the sea counts as open
const MOVE_MS = 2500                          // how long the ice takes to become that of another day
const DAY_MS = 86_400_000

/**
 * The two maps around a moment, and how far it is from the first to the second.
 * @param {number} ms
 */
export function mapsAround(ms) {
  const date = new Date(ms), year = date.getUTCFullYear(), isLeap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1
  let day = Math.floor((ms - Date.UTC(year, 0, 1)) / DAY_MS)
  if (isLeap && day > 59) day--               // the maps have 365 days: 29 February shares that of 1 March
  const at = (day - FIRST_DAY) / STEP, before = Math.floor(at)
  return { day, first: (before + MAPS) % MAPS, second: (before + 1) % MAPS, mix: at - before }
}

// ---------- reading the maps ----------

// They are on the polar projection of the NSIDC, on the Hughes ellipsoid, true to size at 70 degrees
const ECCENTRICITY = 0.081816153
const SCALE = (() => {
  const s = Math.sin(70 * Math.PI / 180), c = Math.cos(70 * Math.PI / 180), e = ECCENTRICITY
  return 6378273 * c / Math.sqrt(1 - (e * s) ** 2) / (c / (1 + s) / ((1 - e * s) / (1 + e * s)) ** (e / 2))
})()
const place = ({ left, top, width, height }) => `vec4(${left}.0, ${top}.0, ${width * CELL}.0, ${height * CELL}.0)`

const READ_ICE = `
uniform sampler2D uIceNorth; uniform sampler2D uIceSouth; uniform sampler2D uLandIce;
uniform float uSeaIce; uniform float uGlaciers;

// Metres from the pole, on the map of its hemisphere
vec2 onPolarMap(vec3 n) {
  float s = abs(n.y), e = ${ECCENTRICITY} * s;
  vec2 p = ${SCALE.toFixed(1)} * pow((1.0 + e) / (1.0 - e), ${ECCENTRICITY / 2}) / (1.0 + s) * vec2(n.x, -n.z);
  return n.y > 0.0 ? vec2(p.y + p.x, p.y - p.x) * 0.70710678 : p.yx;      // the north map is turned by 45 degrees
}

// Smooth reading of a map with large cells (cubic, in four steps)
float readSmooth(sampler2D map, vec2 uv) {
  vec2 size = vec2(textureSize(map, 0)), at = uv * size - 0.5, f = fract(at), base = floor(at);
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 low = w0 + w1, high = w2 + w3, a = (base + w1 / low - 0.5) / size, b = (base + 1.5 + w3 / high) / size;
  return low.y * (low.x * texture2D(map, a).r + high.x * texture2D(map, vec2(b.x, a.y)).r)
       + high.y * (low.x * texture2D(map, vec2(a.x, b.y)).r + high.x * texture2D(map, b).r);
}

// How much of the sea is covered, from 0 to 1
float seaIceAt(vec3 n, vec2 polar) {
  if (abs(n.y) < 0.5) return 0.0;
  vec4 place = n.y > 0.0 ? ${place(NORTH)} : ${place(SOUTH)};
  vec2 uv = vec2(polar.x - place.x, place.y - polar.y) / place.zw;
  if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return 0.0;
  return n.y > 0.0 ? readSmooth(uIceNorth, uv) : readSmooth(uIceSouth, uv);
}
`

/** For other drawings on the sea: iceCover(n, uv) says how much ice is over it, from 0 to 1. It needs the uniforms of createIce. */
export const ICE_COVER = `${READ_ICE}
float iceCover(vec3 n, vec2 uv) {
  float seaIce = seaIceAt(n, onPolarMap(n)) * uSeaIce;
  return max(seaIce * smoothstep(${EDGE} - 0.05, ${EDGE} + 0.05, seaIce), texture2D(uLandIce, uv).r * uGlaciers);
}
`

// ---------- drawing it ----------

const FUNCTIONS = `${READ_ICE}
uniform sampler2D uSea; uniform float uIcePaper; uniform float uIceLine;
varying vec3 vOnGlobe;

vec2 scatter(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

// Two smooth random numbers, from 0 to 1
vec2 cloud(vec2 p) {
  vec2 c = floor(p), f = p - c;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(scatter(c), scatter(c + vec2(1.0, 0.0)), f.x), mix(scatter(c + vec2(0.0, 1.0)), scatter(c + 1.0), f.x), f.y);
}

// Uneven clouds, from 0 to 1, about 0.5 on average. Detail finer than a pixel is left out
float clouds(vec2 p, float pixel) {
  float sum = 0.0, weight = 0.5, total = 0.0;
  for (int i = 0; i < 5; i++) {
    sum += weight * (pixel < 0.7 ? mix(cloud(p).x, 0.5, smoothstep(0.25, 0.7, pixel)) : 0.5);
    total += weight;
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 13.7;
    pixel *= 2.0;
    weight *= 0.56;
  }
  return sum / total;
}

// Pack ice that covers this share of the sea. x: ice or water, y: its tone, about 0.5
vec2 packIce(vec2 km, float share, float pixel) {
  float broad = mix(cloud(km / 260.0 + 20.0).x, cloud(km / 120.0 + 50.0).x, 0.35);
  float tone = 0.5 + 0.5 * (broad - 0.5);
  if (share > 0.995 || pixel > 35.0) return vec2(share, tone);

  // Currents bend everything a little
  km += 70.0 * (cloud(km / 210.0 + 5.0) - 0.5) + 26.0 * (cloud(km / 74.0 + 9.0) - 0.5);
  float drift = clouds(km / 44.0, pixel / 44.0);

  // Floes, with ragged sides. Each is there or not as a whole, so where the ice is loose it thins out unevenly
  float isNear = 1.0 - smoothstep(0.2, 0.5, pixel / 17.0), floe = 0.5, gap = 1.0;
  if (isNear > 0.0) {
    vec2 p = km / 17.0;
    p += 0.9 * (cloud(p * 0.9 + 3.0) - 0.5) + 0.5 * (cloud(p * 2.3 + 11.0) - 0.5) + 0.25 * (cloud(p * 5.1 + 23.0) - 0.5);
    vec2 cell = floor(p), id = cell;
    float first = 9.0, second = 9.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 other = cell + vec2(i, j);
      float d = distance(other + scatter(other), p);
      if (d < first) { second = first; first = d; id = other; } else if (d < second) second = d;
    }
    floe = mix(0.5, scatter(id + 7.0).x, isNear);
    gap = second - first;
  }

  // Slush fills a part of the water between the floes. LEVEL is worked out so that the two together cover the share asked for: 0, 10%, 20%...
  const float LEVEL[11] = float[11](1.1, 0.723, 0.656, 0.606, 0.562, 0.518, 0.473, 0.427, 0.381, 0.32, 0.14);
  float s = share * 10.0, loose = smoothstep(0.98, 0.6, share), slush = 0.3 * share;
  int k = int(min(s, 9.0));
  float height = drift + 0.3 * (floe - 0.5) - mix(LEVEL[k], LEVEL[k + 1], s - float(k));
  float ice = smoothstep(-0.1, 0.1, height) * (1.0 - 0.4 * loose * isNear * smoothstep(0.2, 0.02, gap));
  ice = mix(slush + (1.0 - slush) * ice, share, smoothstep(0.35, 0.8, pixel / 44.0));
  return vec2(ice, clamp(tone + 0.35 * loose * (floe - 0.5), 0.0, 1.0));
}
`

const COLOUR = `
{
  const float ICE_FILL = 1.01, ICE_EDGE = 1.16;
  vec3 n = normalize(vOnGlobe);
  float land = texture2D(uLandIce, vMapUv).r * uGlaciers, landIce = smoothstep(0.35, 0.65, land), sea = texture2D(uSea, vMapUv).r;

  // Around Antarctica the coast is that of the ice shelves: what is not ice is sea, in the colour it has everywhere else
  if (n.y < -0.8660254) {
    sea = mix(sea, 1.0 - land, uGlaciers);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.93, 0.96, 1.02), vec3(0.91), uIcePaper), uGlaciers);
    oceanFactor = sea * (1.0 - uIcePaper);
  }

  vec2 polar = onPolarMap(n);
  float pixel = max(length(dFdx(polar)), length(dFdy(polar)));
  float covered = seaIceAt(n, polar), slope = max(length(vec2(dFdx(covered), dFdy(covered))), 1e-5), pixelsIn = (covered - ${EDGE}) / slope;
  if (uSeaIce > 0.0 && sea > 0.0 && pixelsIn > -4.0) {
    if (uIcePaper < 1.0) {      // a little lighter than the pale sea of the globe
      vec2 pack = packIce(polar / 1000.0, clamp(covered * smoothstep(-1.0, 1.0, pixelsIn), 0.0, 1.0), pixel / 1000.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.5, 1.55, 1.63) * (0.9 + 0.2 * pack.y), pack.x * sea * uSeaIce * (1.0 - uIcePaper));
    }
    // In Paper Mode it is one even grey, lighter than the sea, with an edge that is lighter still
    float line = 1.0 - smoothstep(uIceLine - 0.5, uIceLine + 0.5, abs(pixelsIn)), drawn = max(line, smoothstep(-0.5, 0.5, pixelsIn));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(mix(ICE_FILL, ICE_EDGE, line)), drawn * smoothstep(0.4, 0.6, sea) * uSeaIce * uIcePaper);
  }

  // Glaciers are whiter. In Paper Mode they get a thin outline
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(1.95, 1.99, 2.05) * mix(0.86, 1.0, elevation), vec3(1.12), uIcePaper), landIce);
  float landSlope = fwidth(land), coast = 1.0 - smoothstep(0.5, 1.3, abs(land - 0.5) / max(landSlope, 0.02));
  diffuseColor.rgb *= 1.0 - 0.45 * coast * step(0.02, landSlope) * uIcePaper;
}
`

// ---------- its files ----------

const LENGTH = NORTH.width * NORTH.height + SOUTH.width * SOUTH.height

async function loadMap(index) {
  const response = await fetch(`/sea-ice/${String(index + 1).padStart(2, '0')}.bin`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const map = new Uint8Array(await new Response(stream).arrayBuffer())
  if (map.length !== LENGTH) throw new Error(`Sea ice map ${index + 1} has the wrong size`)
  return map
}

/**
 * @param {object} options
 * @param {THREE.Texture} options.oceanMask - white where there is sea
 * @param {number} options.anisotropy
 * @param {number} options.pixelRatio - for the width of the line in Paper Mode
 */
export function createIce({ oceanMask, anisotropy, pixelRatio }) {
  const mapTexture = ({ width, height }) => {
    const texture = new THREE.DataTexture(new Uint8Array(width * height), width, height, THREE.RedFormat)
    texture.minFilter = texture.magFilter = THREE.LinearFilter
    texture.needsUpdate = true
    return texture
  }
  const north = mapTexture(NORTH), south = mapTexture(SOUTH)
  const uniforms = {
    uIceNorth: { value: north }, uIceSouth: { value: south }, uLandIce: { value: null }, uSea: { value: oceanMask },
    uSeaIce: { value: 0 }, uGlaciers: { value: 0 }, uIcePaper: { value: 0 }, uIceLine: { value: 0.5 * pixelRatio + 0.1 },
  }

  let isSwitchedOn = 1, hasMaps = 0           // 0 to 1, both eased
  let landIceSince = null
  let wantedDay = null, from = null, to = null, since = 0

  const landIce = new THREE.TextureLoader().load('/land-ice.webp', () => { landIceSince = 0 }, undefined, (error) => console.error('Error loading land ice:', error))
  landIce.format = THREE.RedFormat
  landIce.anisotropy = anisotropy
  uniforms.uLandIce.value = landIce

  const saved = new Map()                     // the last maps used, by index
  const getMap = (index) => {
    const map = saved.get(index) ?? loadMap(index)
    saved.delete(index)
    saved.set(index, map)
    if (saved.size > 8) saved.delete(saved.keys().next().value)
    return map
  }

  const askFor = (ms) => {
    const { day, first, second, mix } = mapsAround(ms)
    if (day === wantedDay) return
    wantedDay = day
    Promise.all([getMap(first), getMap(second)]).then(([a, b]) => {
      if (day !== wantedDay) return           // another day was asked for in the meantime
      from = to && shownValues()
      to = new Float32Array(LENGTH)
      for (let i = 0; i < LENGTH; i++) to[i] = (a[i] + (b[i] - a[i]) * mix) * 2.55
      since = 0
    }).catch((error) => {
      saved.delete(first)
      saved.delete(second)
      console.error('Error loading sea ice:', error)
    })
  }

  const progress = () => { const t = Math.min(1, since / MOVE_MS); return t * t * (3 - 2 * t) }
  const shownValues = () => {
    const t = progress()
    return from && t < 1 ? to.map((value, i) => from[i] + (value - from[i]) * t) : to
  }
  const draw = (values) => {
    const length = north.image.data.length
    for (let i = 0; i < length; i++) north.image.data[i] = values[i] + 0.5
    for (let i = 0; i < south.image.data.length; i++) south.image.data[i] = values[length + i] + 0.5
    north.needsUpdate = south.needsUpdate = true
  }

  return {
    uniforms,

    /** Changes with every change of the picture. App.jsx puts it on the material, where sceneWatcher.js sees it. */
    version: 0,

    /** @param {number} value - 0 to 1, when the layer is switched off or on. Glaciers stay */
    setSeaIce(value) {
      isSwitchedOn = value
      uniforms.uSeaIce.value = isSwitchedOn * hasMaps
      this.version++
    },

    /** @param {number} value - 0 in colour, 1 in Paper Mode */
    setPaper(value) {
      uniforms.uIcePaper.value = value
      this.version++
    },

    /**
     * Call it before each frame.
     * @param {number} ms - a moment on the day to show. When the day changes, the ice grows or melts to the new one
     * @param {number} elapsed - ms since the last frame
     */
    update(ms, elapsed) {
      askFor(ms)
      if (landIceSince !== null && uniforms.uGlaciers.value < 1) {
        landIceSince += elapsed
        uniforms.uGlaciers.value = Math.min(1, landIceSince / 600)
        this.version++
      }
      if (!to || since >= MOVE_MS) return
      since += elapsed
      draw(shownValues())
      if (hasMaps < 1) {                      // the first time it fades in
        hasMaps = progress()
        uniforms.uSeaIce.value = isSwitchedOn * hasMaps
      }
      this.version++
    },

    /** Adds the ice to the globe's material. Call it from onBeforeCompile, after the colours of land and sea. */
    addTo(shader) {
      Object.assign(shader.uniforms, uniforms)
      shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec3 vOnGlobe;\nvoid main() {\n  vOnGlobe = position;')
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `${FUNCTIONS}\nvoid main() {`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOUR}`)
    },

    dispose() {
      wantedDay = NaN
      for (const texture of [north, south, landIce]) texture.dispose()
    },
  }
}
