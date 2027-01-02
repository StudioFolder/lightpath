import * as THREE from 'three'
import * as Aurora from './auroraUtils.js'

// The auroral oval, drawn as a volume of light around both poles.
// Used by the app and by prototypes/aurora, so the two always look the same.
//
// How it works, in three steps:
//   1. setSeason()  the strength of the aurora by magnetic latitude and hour, for one time of year and activity
//   2. prepare()    that strength placed on the globe for one moment, in two small round maps, one per pole
//   3. the mesh     every line of sight adds up the light it crosses in those maps, between 92 and 420 km up

const D2R = Math.PI / 180

// ---------- 1. the strength of the aurora ----------

// Rows are magnetic latitudes 35° to 90°, columns are half-hours of magnetic local time
const LIGHT_ROWS = 56, LIGHT_COLUMNS = 48
const FIRST_FLUX_ROW = 10             // the model starts at 45°

/**
 * How bright to draw the energy the aurora brings in (erg cm⁻² s⁻¹). Four parts in proportion to it, so that
 * an ordinary night is faint and only a storm is bright, and one part that rises fast and levels off, which
 * keeps the faintest aurora in view. The two agree on the night side of the oval in a Kp 7 storm.
 */
const STORM = 7.6                     // erg cm⁻² s⁻¹ there, in mid-January
const seenOf = flux => flux * flux / (flux + 0.3)
const levelledOff = seen => seen / (seen + 2)
const IN_PROPORTION = levelledOff(seenOf(STORM)) / seenOf(STORM)
const brightness = flux => {
  const seen = seenOf(flux)
  return 0.2 * levelledOff(seen) + 0.8 * IN_PROPORTION * seen
}

/**
 * The light to draw, from the energy the aurora brings in. The model is uneven where the aurora is
 * far too weak to see, and stops dead at 50°, so it is smoothed over about 1.5° and 1 hour, and the
 * last traces (well under the 1 erg an eye needs) run out to nothing with no edge.
 */
function lightField(fluxAt) {
  const bell = (distance, width) => Math.exp(-0.5 * (distance / width) ** 2)
  const alongHours = new Float32Array(LIGHT_ROWS * LIGHT_COLUMNS)
  const light = new Float32Array(LIGHT_ROWS * LIGHT_COLUMNS)

  for (let row = FIRST_FLUX_ROW; row < LIGHT_ROWS; row++) {
    // Wider near the pole, to cover the same distance on the ground at every latitude
    const width = Math.min(0.84 / Math.max(Math.cos((35 + row) * D2R), 0.02), 40)
    const weights = Array.from({ length: 48 }, (_, i) => bell(i - 24, width))
    for (let column = 0; column < LIGHT_COLUMNS; column++) {
      let sum = 0, total = 0
      for (let d = -24; d < 24; d++) {
        const weight = weights[d + 24]
        sum += weight * fluxAt((row - FIRST_FLUX_ROW) * LIGHT_COLUMNS + (column + d + LIGHT_COLUMNS) % LIGHT_COLUMNS)
        total += weight
      }
      alongHours[row * LIGHT_COLUMNS + column] = sum / total
    }
  }

  const lastRow = LIGHT_ROWS - 1
  const weights = Array.from({ length: 11 }, (_, i) => bell(i - 5, 1.5))
  for (let row = 0; row < LIGHT_ROWS; row++) {
    for (let column = 0; column < LIGHT_COLUMNS; column++) {
      let sum = 0, total = 0
      for (let d = -5; d <= 5; d++) {
        const weight = weights[d + 5]
        const isPastPole = row + d > lastRow      // carry on down the other side of the clock
        const r = isPastPole ? 2 * lastRow - row - d : Math.max(row + d, 0)
        const c = isPastPole ? (column + 24) % LIGHT_COLUMNS : column
        sum += weight * alongHours[r * LIGHT_COLUMNS + c]
        total += weight
      }
      light[row * LIGHT_COLUMNS + column] = brightness(sum / total)
    }
  }
  return light
}

// ---------- data for the shaders ----------

const MAGNETIC = { width: 480, height: 241 }             // every 0.75° on the globe

// Position in the magnetic field for every place on Earth
function magneticTexture() {
  const { width, height } = MAGNETIC
  const data = new Float32Array(width * height * 4), vector = [0, 0, 0]
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      Aurora.magVector(-90 + j * 0.75, i * 0.75, vector)
      data.set(vector, (j * width + i) * 4)
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType)
  texture.needsUpdate = true
  return texture
}

// Shared by the oval and by the lines of the prototype
export const SHADER_TOOLS = `
  precision highp float; precision highp sampler2D;
  uniform vec3 uSun; uniform float uSunMlon; uniform float uPaper; uniform sampler2D uMagnetic;

  // Reads between the points of a texture, wrapping sideways
  vec4 grid(sampler2D t, vec2 p, ivec2 n, int row) {
    vec2 f = floor(p), w = p - f;
    int x0 = int(mod(f.x, float(n.x))), x1 = int(mod(f.x + 1.0, float(n.x)));
    int y0 = clamp(int(f.y), 0, n.y - 1), y1 = min(y0 + 1, n.y - 1);
    return mix(mix(texelFetch(t, ivec2(x0, row + y0), 0), texelFetch(t, ivec2(x1, row + y0), 0), w.x),
               mix(texelFetch(t, ivec2(x0, row + y1), 0), texelFetch(t, ivec2(x1, row + y1), 0), w.x), w.y);
  }
  // Magnetic latitude and longitude of a direction from the centre of the Earth
  vec2 magneticAt(vec3 n) {
    float lat = degrees(asin(clamp(n.y, -1.0, 1.0))), lon = degrees(atan(-n.z, n.x));
    vec3 m = normalize(grid(uMagnetic, vec2(mod(lon, 360.0), lat + 90.0) / 0.75, ivec2(${MAGNETIC.width}, ${MAGNETIC.height}), 0).xyz);
    return vec2(degrees(asin(clamp(m.z, -1.0, 1.0))), degrees(atan(m.y, m.x)));
  }
  float localTime(float mlon) { return mod(12.0 + (mlon - uSunMlon) / 15.0, 24.0); }
  // Full with the sun 16° below the horizon, none at 10°
  float darkness(vec3 n) { return 1.0 - smoothstep(-0.27564, -0.17365, dot(n, uSun)); }
`

// ---------- 2. the maps, one per pole ----------

const MAP_SIZE = 512

const MAP_VERTEX = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`
// North on the left, south on the right, each seen from the axis of the Earth down to about 30° of latitude
const MAP_FRAGMENT = `
  ${SHADER_TOOLS}
  uniform sampler2D uLight; uniform vec3 uAircraft; uniform float uInSight;
  varying vec2 vUv;

  // Strength by magnetic latitude and local time: a smooth curve through the 4 × 4 nearest points, so the drawing has no kinks
  float cubic(vec4 p, float t) {
    return p.y + 0.5 * t * (p.z - p.x + t * (2.0 * p.x - 5.0 * p.y + 4.0 * p.z - p.w + t * (3.0 * (p.y - p.z) + p.w - p.x)));
  }
  float lightAt(float mlat, float hour) {
    vec2 p = vec2(hour * 2.0, abs(mlat) - 35.0), f = floor(p), w = p - f;
    if (p.y < 0.0) return 0.0;
    int block = mlat < 0.0 ? ${LIGHT_ROWS} : 0;
    vec4 across;
    for (int j = 0; j < 4; j++) {
      int row = clamp(int(f.y) + j - 1, 0, ${LIGHT_ROWS - 1}) + block;
      vec4 along;
      for (int i = 0; i < 4; i++) along[i] = texelFetch(uLight, ivec2((int(f.x) + i + ${LIGHT_COLUMNS - 1}) % ${LIGHT_COLUMNS}, row), 0).r;
      across[j] = cubic(along, w.x);
    }
    return max(cubic(across, w.y), 0.0);
  }

  void main() {
    vec2 q = (vec2(fract(vUv.x * 2.0), vUv.y) * 2.0 - 1.0) * 0.6;
    float k = dot(q, q);
    vec3 n = vec3(2.0 * q.x, 1.0 - k, 2.0 * q.y) / (1.0 + k);
    if (vUv.x > 0.5) n.y = -n.y;

    vec2 magnetic = magneticAt(n);
    float hour = localTime(magnetic.y);
    float strength = lightAt(magnetic.x, hour);
    float away = degrees(acos(clamp(dot(n, uAircraft), -1.0, 1.0)));
    float sight = uInSight * (1.0 - smoothstep(3.0, 13.0, away));      // a little brighter where the aircraft can see it
    float midday = (1.0 - smoothstep(0.0, 4.0, abs(hour - 12.0))) * (1.0 - smoothstep(78.0, 87.0, abs(magnetic.x)));      // high and red there

    gl_FragColor = vec4(strength * darkness(n) * mix(0.72, 1.1, sight), midday, strength, 1.0);
  }
`

// ---------- 3. the volume ----------

// The green of oxygen, and how quickly light builds up to a solid colour. Anything that should look like
// the oval's own light uses both, with auroraBlending
export const AURORA_GLSL = `
  const vec3 GREEN = vec3(0.20, 1.0, 0.44);
  float glow(float light) { return 1.0 - exp(-0.74 * light); }
`
// Light adds up on the dark globe; in Paper Mode it is white ink on the globe and dark ink around it
export const auroraBlending = (isPaper) => ({
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: isPaper ? THREE.OneFactor : THREE.OneMinusDstColorFactor,
  blendDst: isPaper ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor,
})

const TOP_KM = 420, BOTTOM_KM = 92, EARTH_KM = 6371.2

const VOLUME_VERTEX = `
  uniform float uHeight;
  varying vec3 vPosition;
  void main() {
    vPosition = position * (1.0 + uHeight * ${TOP_KM}.0 / ${EARTH_KM});
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vPosition, 1.0);
  }
`
// It is one body: its density falls off gradually with height, and its colour turns with height too,
// from the green of oxygen low down to the red of the thin air above
const volumeFragment = (steps) => `
  precision highp float;
  uniform float uHeight; uniform float uPaper; uniform float uOpacity; uniform vec3 uPole; uniform vec3 uSun; uniform sampler2D uMaps;
  varying vec3 vPosition;
  const int STEPS = ${steps};
  const vec3 RED = vec3(0.92, 0.24, 0.38);
  ${AURORA_GLSL}

  // r: light, g: midday, b: strength
  vec4 mapAt(vec3 n) {
    vec2 q = n.xz / (1.0 + abs(n.y)) / 0.6;
    if (dot(q, q) > 0.97) return vec4(0.0);
    q = q * 0.5 + 0.5;
    return texture2D(uMaps, vec2((q.x + (n.y < 0.0 ? 1.0 : 0.0)) * 0.5, q.y));
  }
  float kmAt(vec3 p) { return (length(p) / 2.0 - 1.0) * ${EARTH_KM} / uHeight; }
  // Share of the light found below this height
  float below(float km, float depth) {
    return 0.72 * exp(-exp((118.0 - km) / (24.0 * depth))) + 0.28 * exp(-exp((150.0 - km) / (46.0 * depth)));
  }

  void main() {
    // Where this line of sight enters and leaves the layer
    vec3 o = cameraPosition, d = normalize(vPosition - o);
    float outer = 2.0 * (1.0 + uHeight * ${TOP_KM}.0 / ${EARTH_KM}), inner = 2.0 * (1.0 + uHeight * ${BOTTOM_KM}.0 / ${EARTH_KM});
    float b = dot(o, d), h = b * b - dot(o, o), q = h + outer * outer;
    if (q <= 0.0) discard;
    float t0 = -b - sqrt(q), t1 = -b + sqrt(q), isSpace = 1.0;
    if (h + 4.0 > 0.0) { t1 = -b - sqrt(h + inner * inner); isSpace = 0.0; }      // the Earth is behind

    // Most of the globe has no aurora: nothing to add up where the maps are empty all the way, nearer the
    // equator than about 29° and wherever the sun is less than 10° below the horizon. The two ends and the
    // middle tell, with some margin: they are at most 22° apart
    vec3 first = normalize(o + d * t0), middle = normalize(o + d * 0.5 * (t0 + t1)), last = normalize(o + d * t1);
    if (max(max(abs(first.y), abs(middle.y)), abs(last.y)) < 0.44) discard;
    if (min(min(dot(first, uSun), dot(middle, uSun)), dot(last, uSun)) > -0.135) discard;

    float dt = (t1 - t0) / float(STEPS);
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float km0 = kmAt(o + d * t0), light = 0.0;
    vec3 tint = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      float t = t0 + dt * float(i), km1 = kmAt(o + d * (t + dt)), km = 0.5 * (km0 + km1);
      vec3 n = normalize(o + d * (t + dt * mix(0.5, grain, isSpace)));
      vec4 s = mapAt(normalize(n + sign(n.y) * uPole * 0.54 * (km - 110.0) / 6481.0));      // down the magnetic field line, to where the strength is known
      if (s.r > 0.0) {
        float depth = 0.75 + 0.6 * s.b, dh = max(abs(km1 - km0), 0.5);
        float x = abs(below(km + 0.5 * dh, depth) - below(km - 0.5 * dh, depth)) * dt * 3185.6 / uHeight / dh * s.r;
        light += x;
        tint += x * mix(GREEN, RED, max(smoothstep(115.0, 270.0, km), 0.85 * s.g));
      }
      km0 = km1;
    }
    float a = glow(light) * uOpacity;
    if (a <= 0.0) discard;

    // Screens have only 256 steps per colour: a little noise in each colour hides them in the faint parts
    vec3 u = fract(vec3(gl_FragCoord.xyx) * vec3(0.1031, 0.1030, 0.0973));
    u += dot(u, u.yxz + 33.33);
    vec3 noise = fract((u.xxy + u.yxx) * u.zyx) + fract((u.yzx + u.zyy) * u.xzy) - 1.0;
    if (uPaper > 0.5) {
      gl_FragColor = vec4(max(vec3(mix(1.0, 0.15, isSpace)) * a + noise.x * min(1.0, a * 255.0) / 255.0, 0.0), a);
    } else {
      vec3 colour = tint / max(light, 1e-5) * a;
      gl_FragColor = vec4(max(colour + noise * min(vec3(1.0), colour * 255.0) / 255.0, 0.0), 0.0);
    }
  }
`

/**
 * Creates the oval. Load the aurora tables first (Aurora.loadTables).
 * After any change, call prepare() before drawing the scene: it does nothing when nothing changed.
 */
export function createAuroraOval({ renderer, steps = 28 }) {
  // North in the first rows, south after
  const light = new THREE.DataTexture(new Float32Array(LIGHT_ROWS * LIGHT_COLUMNS * 2), LIGHT_COLUMNS, LIGHT_ROWS * 2, THREE.RedFormat, THREE.FloatType)
  const [x, y, z] = Aurora.fromMag(90, 0)

  // One set for both shaders. The volume doesn't read them all, but having the sun among its own
  // uniforms is what tells the app's scene watcher that the picture has changed.
  const uniforms = {
    uSun: { value: new THREE.Vector3(1, 0, 0) },
    uSunMlon: { value: 0 },
    uMagnetic: { value: magneticTexture() },
    uLight: { value: light },
    uAircraft: { value: new THREE.Vector3(0, 1, 0) },
    uInSight: { value: 0 },
    uPole: { value: new THREE.Vector3(x, z, -y) },
    uHeight: { value: 1.2 },          // times true scale
    uPaper: { value: 0 },
    uOpacity: { value: 1 },
    uMaps: { value: null },
  }

  const maps = new THREE.WebGLRenderTarget(MAP_SIZE * 2, MAP_SIZE, {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false,
  })
  uniforms.uMaps.value = maps.texture

  const { uMaps: _maps, ...mapUniforms } = uniforms      // a shader can't read the texture it is drawing
  const mapMaterial = new THREE.ShaderMaterial({
    uniforms: mapUniforms, vertexShader: MAP_VERTEX, fragmentShader: MAP_FRAGMENT, depthTest: false, depthWrite: false,
  })
  const mapQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mapMaterial)
  const mapScene = new THREE.Scene(), mapCamera = new THREE.Camera()
  mapScene.add(mapQuad)

  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VOLUME_VERTEX, fragmentShader: volumeFragment(steps),
    transparent: true, depthWrite: false, premultipliedAlpha: true,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2, 128, 96), material)
  mesh.name = 'aurora-oval'
  mesh.frustumCulled = false

  let isStale = true
  let day = null, activity = null, time = null
  let flux = null                 // [north, south] for that day, at every Kp from 0 to 9

  const oval = {
    mesh,
    uniforms,

    /** Time of year (ms) and activity (Kp). Cheap enough to call on every frame. */
    setSeason(ms, kp) {
      const newDay = Math.round(Aurora.dayOfYear(ms))
      const newActivity = Aurora.clamp(Math.round(kp * 50) / 50, 0, 9)      // steps too small to see
      if (newDay === day && newActivity === activity) return
      if (newDay !== day) flux = [false, true].map(isSouth => Aurora.fluxFields(newDay, isSouth))
      day = newDay
      activity = newActivity

      const level = Math.min(Math.floor(activity), 8), between = activity - level
      flux.forEach((levels, hemisphere) => {
        const field = lightField(i => levels[level][i] * (1 - between) + levels[level + 1][i] * between)
        light.image.data.set(field, hemisphere * field.length)
      })
      light.needsUpdate = true
      isStale = true
    },

    /** The moment to draw (ms), and the direction of the sun in the scene. */
    setTime(ms, sunDirection) {
      if (time !== null && Math.abs(ms - time) < 1000) return      // too little to see
      time = ms
      uniforms.uSun.value.copy(sunDirection)
      uniforms.uSunMlon.value = Aurora.sunMagLon(ms)
      isStale = true
    },

    /** Where the aircraft is, and how dark the sky is there (0 to 1). */
    setAircraft(position, dark) {
      uniforms.uAircraft.value.copy(position).normalize()
      uniforms.uInSight.value = dark
      isStale = true
    },

    setHeight(times) { uniforms.uHeight.value = times },
    setOpacity(opacity) { uniforms.uOpacity.value = opacity },

    setPaper(isPaper) {
      uniforms.uPaper.value = isPaper ? 1 : 0
      Object.assign(material, auroraBlending(isPaper))
    },

    prepare() {
      if (!isStale) return
      isStale = false
      const target = renderer.getRenderTarget()
      renderer.setRenderTarget(maps)
      renderer.render(mapScene, mapCamera)
      renderer.setRenderTarget(target)
    },

    dispose() {
      for (const { value } of [uniforms.uMagnetic, uniforms.uLight]) value.dispose()
      maps.dispose()
      for (const object of [mapQuad, mesh]) { object.geometry.dispose(); object.material.dispose() }
    },
  }
  oval.setPaper(false)
  return oval
}
