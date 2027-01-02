/**
 * Eclipse globe layer: the moon's shadow and the path of totality.
 *
 * Ported from archive/eclipse-prototype-1-shadow.html. Two meshes:
 *
 *   - a shadow overlay sphere whose fragment shader runs the Besselian engine
 *     per fragment (the time-dependent elements are evaluated on the CPU once
 *     per update and passed as uniforms) and dims the sunlit side by the
 *     obscuration, with a darker soft-edged core for the umbra;
 *   - a faint grey band between the northern and southern limits, built
 *     lazily in an idle callback the first time an eclipse is shown and cached
 *     per eclipse.
 *
 * Both are hidden (no draw cost) whenever the time is outside every
 * catalogue eclipse's validity window. Every look parameter lives in
 * ECLIPSE_STYLE so it can be tuned in one place; the shader reads the values
 * from uniforms on every update, so edits take effect live.
 *
 * Depends on three and the eclipse engine only, never on suncalc.
 */
import * as THREE from 'three'
import { ephemerisHours, evaluateElements, findActiveEclipse, computePathOfTotality } from './eclipseUtils.js'
import { latLonToVector3 } from './geoUtils.js'

export const ECLIPSE_STYLE = {
  shadow: {
    // Partial shadow: alpha = strength · obscuration^curve
    strength: 0.62,
    strengthPaper: 0.46,
    curve: 1.6,
    // Approaching totality: from `approachStart` obscuration upwards the shade
    // ramps towards `approachStrength` of the core alpha (display only, so the
    // partial shadow and the umbra read as one continuous falloff)
    approachStart: 0.88,
    approachCurve: 2.0,
    approachStrength: 0.7,
    // Umbra core: alpha inside, and the half-width of its soft edge in Earth
    // radii (0.004 ≈ 25 km). Lighter on paper, where the plane is black
    coreStrength: 0.9,
    coreStrengthPaper: 0.66,
    coreSoftness: 0.004,
    // Sphere the shader is drawn on
    radius: 2.004,
    segments: 192,
  },
  contours: {
    // Obscuration step between contour lines; 0 disables them
    spacing: 0.2,
    // Line width in screen-derivative units (1 ≈ one pixel)
    width: 1.2,
    // Colour mode: pale lines at a fixed alpha over the black shade.
    // Paper mode: dark lines never lighter than the shade they sit on.
    colour: 0xffffff,
    opacity: 0.32,
    colourPaper: 0x000000,
    opacityPaper: 0.45,
  },
  band: {
    colour: 0xdfe1e3,
    opacity: 0.12,
    colourPaper: 0x1a1a1a,
    opacityPaper: 0.14,
    // The band fades out over this many minutes at each end, so it doesn't
    // stop on a hard edge where the path meets sunrise or sunset
    endFadeMinutes: 12,
    radius: 2.0035,
  },
  // Part of the globe's shading: over the night (-2), under the moonlight
  // (-1.7), the air (-1.5), the aurora (-1) and every line and flight (from
  // -0.5). The flight path ignores depth, so only this order keeps it on top.
  bandRenderOrder: -1.95,
  shadowRenderOrder: -1.9,
}

const DEG = Math.PI / 180
const DELTA_T_HOUR_ANGLE_RATE = 0.00417807 // degrees of hour angle per second of ΔT

/** The shader needs highp for the fundamental-plane arithmetic (~1e-4 Earth radii). */
export function isEclipseLayerSupported(renderer) {
  return renderer.capabilities.precision === 'highp'
}

const vertexShader = `
  varying vec3 vWorldNormal;
  varying vec3 vToEye;
  void main() {
    vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
    vToEye = cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`

const fragmentShader = `
  uniform float uX, uY, uD, uL1, uL2, uMuK, uTanF1, uTanF2;
  uniform float uShadeStrength, uShadeCurve, uApproachStart, uApproachCurve, uApproachStrength;
  uniform float uCoreStrength, uCoreSoftness;
  uniform float uContourCount, uContourWidth, uContourOpacity, uContourDark;
  uniform vec3 uContourColour;
  uniform vec3 sunDirection;
  uniform float sunDeclination;
  varying vec3 vWorldNormal;
  varying vec3 vToEye;

  // Same darkness curve as the twilight overlay in App.jsx, so the eclipse
  // fades into night exactly as daylight does instead of stopping at ζ = 0.
  float twilightDarkness(vec3 normal) {
    float angleDeg = acos(clamp(dot(normal, sunDirection), -1.0, 1.0)) * 180.0 / 3.14159;
    float latitude = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159;
    float latitudeFactor = cos(abs(latitude) * 3.14159 / 180.0);
    float declinationFactor = 1.0 + (abs(latitude - sunDeclination) / 90.0) * 0.5;
    float obliquityFactor = mix(1.0, 1.4, 1.0 - latitudeFactor) * declinationFactor;
    float twilightWidth = clamp((18.0 * 0.7) * obliquityFactor, 12.0, 28.0);
    float transitionStart = 90.0 - twilightWidth * 0.5;
    float transitionEnd = 90.0 + twilightWidth * 0.5;
    if (angleDeg >= transitionEnd) return 1.0;
    if (angleDeg <= transitionStart) return 0.0;
    return pow(smoothstep(0.0, 1.0, (angleDeg - transitionStart) / (transitionEnd - transitionStart)), 1.5);
  }

  // Fraction of the sun's disc covered: sun of radius 1, moon of radius k,
  // centres s apart (sun radii). Mirrors discObscuration in eclipseUtils.js.
  float overlap(float k, float s) {
    if (s >= 1.0 + k) return 0.0;
    if (s <= abs(1.0 - k)) return k >= 1.0 ? 1.0 : k * k;
    float s2 = s * s, k2 = k * k;
    float a1 = k2 * acos(clamp((s2 + k2 - 1.0) / (2.0 * s * k), -1.0, 1.0));
    float a2 = acos(clamp((s2 + 1.0 - k2) / (2.0 * s), -1.0, 1.0));
    float root = sqrt(max(0.0, (-s + k + 1.0) * (s + k - 1.0) * (s - k + 1.0) * (s + k + 1.0)));
    return (a1 + a2 - 0.5 * root) / 3.14159265;
  }

  void main() {
    vec3 n = normalize(vWorldNormal);
    // Inverse of latLonToVector3
    float lat = asin(clamp(n.y, -1.0, 1.0));
    float lon = atan(-n.z, n.x);
    // Observer in the fundamental plane (sea level)
    float u1 = atan(0.99664719 * tan(lat));
    float rs = 0.99664719 * sin(u1), rc = cos(u1);
    float H = uMuK + lon;
    float xi = rc * sin(H);
    float eta = rs * cos(uD) - rc * cos(H) * sin(uD);
    float zeta = rs * sin(uD) + rc * cos(H) * cos(uD);

    // Nothing where this sphere sticks out from the globe, as on the night side
    float daylight = (1.0 - twilightDarkness(n)) * smoothstep(0.045, 0.055, dot(n, normalize(vToEye)));
    if (daylight <= 0.0) discard;

    float m = length(vec2(uX - xi, uY - eta));
    float L1 = uL1 - zeta * uTanF1, L2 = uL2 - zeta * uTanF2;
    if (m >= L1) discard;
    float obsc = overlap((L1 - L2) / (L1 + L2), 2.0 * m / (L1 + L2));

    float shade = uShadeStrength * pow(obsc, uShadeCurve);
    // Darkening before totality, then the soft-edged core (total eclipses only)
    float approach = pow(smoothstep(uApproachStart, 1.0, obsc), uApproachCurve);
    float core = 1.0 - smoothstep(-uCoreSoftness, uCoreSoftness, m - abs(L2));
    shade = mix(shade, uCoreStrength, L2 < 0.0 ? max(uApproachStrength * approach, core) : 0.0);

    // Obscuration contours, cut inside the umbra
    float c = obsc * uContourCount;
    float w = fwidth(c);
    float line = (1.0 - smoothstep(0.0, uContourWidth * w, abs(fract(c - 0.5) - 0.5)))
      * step(0.5, uContourCount) * step(obsc, 0.995);
    float lineAlpha = mix(uContourOpacity, max(uContourOpacity, shade), uContourDark);

    gl_FragColor = vec4(uContourColour * line, mix(shade, lineAlpha, line) * daylight);
  }`

/**
 * Create the layer. Add `group` to the scene after the twilight sphere and
 * call `update` whenever the sun is repositioned.
 */
export function createEclipseLayer() {
  const group = new THREE.Group()
  group.name = 'eclipse-layer'

  const shadowMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uX: { value: 0 }, uY: { value: 0 }, uD: { value: 0 }, uL1: { value: 0 }, uL2: { value: 0 }, uMuK: { value: 0 },
      uTanF1: { value: 0 }, uTanF2: { value: 0 },
      uShadeStrength: { value: 0 }, uShadeCurve: { value: 1 }, uApproachStart: { value: 1 },
      uApproachCurve: { value: 1 }, uApproachStrength: { value: 0 },
      uCoreStrength: { value: 0 }, uCoreSoftness: { value: 0.001 },
      uContourCount: { value: 0 }, uContourWidth: { value: 1 }, uContourOpacity: { value: 0 }, uContourDark: { value: 0 },
      uContourColour: { value: new THREE.Color(0xffffff) },
      sunDirection: { value: new THREE.Vector3(1, 0, 0) },
      sunDeclination: { value: 0 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  })
  const shadow = new THREE.Mesh(
    new THREE.SphereGeometry(ECLIPSE_STYLE.shadow.radius, ECLIPSE_STYLE.shadow.segments, ECLIPSE_STYLE.shadow.segments),
    shadowMaterial,
  )
  shadow.name = 'eclipse-shadow'
  shadow.renderOrder = ECLIPSE_STYLE.shadowRenderOrder
  shadow.visible = false
  shadow.frustumCulled = false
  group.add(shadow)

  const bands = new Map()       // eclipse id → band mesh
  const pending = new Map()     // eclipse id → idle callback handle
  const ink = { band: new THREE.Color(), bandPaper: new THREE.Color(), lines: new THREE.Color(), linesPaper: new THREE.Color() }
  let paper = 0                 // 0 colour mode, 1 Paper Mode, and the way between the two
  let activeId = null

  const scheduleIdle = (fn) => (typeof window !== 'undefined' && window.requestIdleCallback)
    ? { idle: window.requestIdleCallback(fn, { timeout: 2000 }) }
    : { timer: setTimeout(fn, 0) }
  const cancelIdle = (handle) => {
    if (!handle) return
    if (handle.idle !== undefined) window.cancelIdleCallback(handle.idle)
    else clearTimeout(handle.timer)
  }

  function applyBandStyle(mesh) {
    const s = ECLIPSE_STYLE.band
    mesh.material.color.copy(ink.band.setHex(s.colour)).lerp(ink.bandPaper.setHex(s.colourPaper), paper)
    mesh.material.opacity = THREE.MathUtils.lerp(s.opacity, s.opacityPaper, paper)
  }

  /** Ribbon between the limits; vertex alpha carries the end fade. */
  function buildBand(path) {
    const s = ECLIPSE_STYLE.band
    const { central, north, south } = path
    const n = central.length
    const firstMs = central[0].time, lastMs = central[n - 1].time
    const fadeMs = s.endFadeMinutes * 60e3
    const fade = i => {
      const k = Math.min(1, Math.min(central[i].time - firstMs, lastMs - central[i].time) / fadeMs)
      return k * k * (3 - 2 * k)
    }
    const pos = [], col = []
    for (let i = 0; i < n - 1; i++) {
      const a = north[i], b = south[i], c = north[i + 1], d = south[i + 1]
      if (!a || !b || !c || !d) continue
      const A = latLonToVector3(a.lat, a.lon, s.radius), B = latLonToVector3(b.lat, b.lon, s.radius)
      const C = latLonToVector3(c.lat, c.lon, s.radius), D = latLonToVector3(d.lat, d.lon, s.radius)
      pos.push(A.x, A.y, A.z, B.x, B.y, B.z, C.x, C.y, C.z, B.x, B.y, B.z, D.x, D.y, D.z, C.x, C.y, C.z)
      const f0 = fade(i), f1 = fade(i + 1)
      for (const f of [f0, f0, f1, f0, f1, f1]) col.push(1, 1, 1, f)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 4))
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'eclipse-band'
    mesh.renderOrder = ECLIPSE_STYLE.bandRenderOrder
    mesh.visible = false
    applyBandStyle(mesh)
    return mesh
  }

  function ensureBand(eclipse) {
    if (bands.has(eclipse.id) || pending.has(eclipse.id)) return
    const handle = scheduleIdle(() => {
      pending.delete(eclipse.id)
      const mesh = buildBand(computePathOfTotality(eclipse))
      bands.set(eclipse.id, mesh)
      group.add(mesh)
      mesh.visible = activeId === eclipse.id
    })
    pending.set(eclipse.id, handle)
  }

  function applyShadowStyle() {
    const u = shadowMaterial.uniforms
    const s = ECLIPSE_STYLE.shadow, c = ECLIPSE_STYLE.contours
    u.uShadeStrength.value = THREE.MathUtils.lerp(s.strength, s.strengthPaper, paper)
    u.uShadeCurve.value = s.curve
    u.uApproachStart.value = s.approachStart
    u.uApproachCurve.value = s.approachCurve
    u.uApproachStrength.value = s.approachStrength
    u.uCoreStrength.value = THREE.MathUtils.lerp(s.coreStrength, s.coreStrengthPaper, paper)
    u.uCoreSoftness.value = s.coreSoftness
    u.uContourCount.value = c.spacing > 0 ? 1 / c.spacing : 0
    u.uContourWidth.value = c.width
    u.uContourOpacity.value = THREE.MathUtils.lerp(c.opacity, c.opacityPaper, paper)
    u.uContourDark.value = paper
    u.uContourColour.value.copy(ink.lines.setHex(c.colour)).lerp(ink.linesPaper.setHex(c.colourPaper), paper)
  }

  /**
   * @param {Date} time
   * @param {THREE.Vector3} sunDirection  unit vector towards the sub-solar point
   * @param {number} sunDeclination       degrees
   */
  function update(time, sunDirection, sunDeclination) {
    const eclipse = findActiveEclipse(time)
    activeId = eclipse ? eclipse.id : null
    for (const [id, mesh] of bands) mesh.visible = id === activeId
    if (!eclipse) {
      shadow.visible = false
      return
    }

    ensureBand(eclipse)

    const el = evaluateElements(eclipse, ephemerisHours(eclipse, time))
    const kDeltaT = DELTA_T_HOUR_ANGLE_RATE * eclipse.deltaT
    const u = shadowMaterial.uniforms
    u.uX.value = el.x
    u.uY.value = el.y
    u.uD.value = el.d * DEG
    u.uL1.value = el.l1
    u.uL2.value = el.l2
    u.uMuK.value = (((el.mu - kDeltaT) % 360) + 360) % 360 * DEG
    u.uTanF1.value = eclipse.tanF1
    u.uTanF2.value = eclipse.tanF2
    u.sunDirection.value.copy(sunDirection)
    u.sunDeclination.value = sunDeclination
    applyShadowStyle()
    shadow.visible = true
  }

  /** From colour mode (0) to Paper Mode (1): the band and the contours change, the shade is black in both. */
  function setPaper(amount) {
    paper = amount
    for (const mesh of bands.values()) applyBandStyle(mesh)
    applyShadowStyle()
  }

  function dispose() {
    for (const handle of pending.values()) cancelIdle(handle)
    pending.clear()
    for (const mesh of bands.values()) {
      group.remove(mesh)
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    bands.clear()
    group.remove(shadow)
    shadow.geometry.dispose()
    shadowMaterial.dispose()
  }

  return { group, update, setPaper, dispose }
}
