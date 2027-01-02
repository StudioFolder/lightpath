/**
 * Eclipse globe layer: the moon's shadow and the path of totality.
 *
 * Ported from archive/eclipse-prototype-1-shadow.html. Two meshes:
 *
 *   - a shadow overlay sphere whose fragment shader runs the Besselian engine
 *     per fragment (the time-dependent elements are evaluated on the CPU once
 *     per update and passed as uniforms) and dims the sunlit side by the
 *     obscuration, darkest in the middle of the umbra and with no edge around it;
 *   - a dark band between the northern and southern limits, built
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
import { ephemerisHours, evaluateElements, findActiveEclipse, computePathOfTotality, discObscuration } from './eclipseUtils.js'
import { latLonToVector3, slopeOf } from './geoUtils.js'

export const ECLIPSE_STYLE = {
  shadow: {
    // Partial shadow: alpha = strength · obscuration^curve
    strength: 0.62,
    strengthPaper: 0.46,
    curve: 1.6,
    // Totality: darkest in the middle, and from there one even falloff, with no
    // edge where the umbra ends. Alpha in the middle, and how wide it is in Earth
    // radii (the umbra is about 0.016, the 80% line 0.08)
    coreStrength: 0.92,
    coreStrengthPaper: 0.84,
    coreWidth: 0.036,
    // Sphere the shader is drawn on
    radius: 2.004,
    segments: 192,
  },
  contours: {
    // Obscuration step between contour lines; 0 disables them
    spacing: 0.2,
    // Line width in screen-derivative units (1 ≈ one pixel)
    width: 1.2,
    // Black, and darker than the shade they sit on by this share of what is
    // left of the light, so the inner ones show as well as the outer ones
    colour: 0x000000,
    opacity: 0.5,
    opacityPaper: 0.5,
    // Dashes: pixels from one to the next, where the globe is nearest, and how
    // much of that is ink. They are all as long as each other on the ground
    dashPixels: 11,
    dashInk: 0.56,
  },
  band: {
    colour: 0x0c0d0f,
    // Where the shadow has been already; where it has still to come there is
    // only this share of it. It changes over so many minutes before and after,
    // under the shadow itself
    opacity: 0.36,
    opacityPaper: 0.28,
    ahead: 0.3,
    changeMinutes: 5,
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
const MAX_CONTOURS = 12
const DASH = 0.06               // from one dash to the next in Earth radii, before it is halved or doubled for the height of the camera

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
  uniform float uShadeStrength, uShadeCurve, uCoreStrength, uCoreWidth;
  uniform float uContourCount, uContourWidth, uContourOpacity;
  uniform float uDashes[${MAX_CONTOURS}], uDashTimes, uDashMix, uDashInk;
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

  // turn goes from 0 to 1 once round the shadow, and by perPixel from one pixel to the next
  float dash(float turn, float count, float perPixel) {
    float soft = 0.5 * count * perPixel;
    return 1.0 - smoothstep(0.5 * uDashInk - soft, 0.5 * uDashInk + soft, abs(fract(turn * count) - 0.5));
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

    vec2 away = vec2(uX - xi, uY - eta);
    float m = length(away);
    float L1 = uL1 - zeta * uTanF1, L2 = uL2 - zeta * uTanF2;
    float obsc = overlap((L1 - L2) / (L1 + L2), 2.0 * m / (L1 + L2));
    // How much these change from one pixel to the next: asked before anything is discarded
    float c = obsc * uContourCount, w = fwidth(c), fromEdge = (L1 - m) / fwidth(L1 - m);
    vec2 way = away / max(m, 1e-6);
    float turn = atan(way.y, way.x) / 6.2831853 + 0.5, perPixel = length(vec4(dFdx(way), dFdy(way))) / 6.2831853;

    // Nothing where this sphere sticks out from the globe, as on the night side
    float daylight = (1.0 - twilightDarkness(n)) * smoothstep(0.045, 0.055, dot(n, normalize(vToEye)));
    if (daylight <= 0.0 || m >= L1) discard;

    float shade = uShadeStrength * pow(obsc, uShadeCurve);
    // Total eclipses get darker still towards the middle
    if (L2 < 0.0) shade = mix(shade, uCoreStrength, exp(-m * m / (uCoreWidth * uCoreWidth)));

    // Obscuration contours, cut inside the umbra. The outermost is the edge of
    // the eclipse, where the sun is covered too slowly to find the line by that
    float level = floor(c + 0.5);
    float line = level < 0.5 ? 1.0 - smoothstep(0.0, 1.3 * uContourWidth, fromEdge)
      : (1.0 - smoothstep(0.0, uContourWidth * w, abs(c - level))) * step(obsc, 0.995);
    float count = uDashes[int(min(level, ${MAX_CONTOURS - 1}.0))] * uDashTimes;
    line *= step(0.5, uContourCount) * mix(dash(turn, count, perPixel), dash(turn, 2.0 * count, perPixel), uDashMix);
    float lineAlpha = mix(shade, 1.0, uContourOpacity);

    gl_FragColor = vec4(uContourColour * line, mix(shade, lineAlpha, line) * daylight);
  }`

// The band: how long until the shadow is there, in minutes, tells what is ahead of it and what is behind
const bandVertexShader = `
  attribute float fade;
  attribute float minutes;
  varying float vFade;
  varying float vMinutes;
  void main() {
    vFade = fade;
    vMinutes = minutes;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`
const bandFragmentShader = `
  uniform vec3 uColour;
  uniform float uOpacity, uNow, uAhead, uChange;
  varying float vFade;
  varying float vMinutes;
  void main() {
    gl_FragColor = vec4(uColour, uOpacity * vFade * mix(1.0, uAhead, smoothstep(-uChange, uChange, vMinutes - uNow)));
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
      uShadeStrength: { value: 0 }, uShadeCurve: { value: 1 },
      uCoreStrength: { value: 0 }, uCoreWidth: { value: 1 },
      uContourCount: { value: 0 }, uContourWidth: { value: 1 }, uContourOpacity: { value: 0 },
      uContourColour: { value: new THREE.Color(0x000000) },
      uDashes: { value: new Array(MAX_CONTOURS).fill(1) }, uDashTimes: { value: 1 }, uDashMix: { value: 0 }, uDashInk: { value: 1 },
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
  // From near the ground there are more dashes, each time twice as many, so that they are about as long on the screen
  const size = new THREE.Vector2()
  shadow.onBeforeRender = (renderer, scene, camera) => {
    const pixels = renderer.getSize(size).y / slopeOf(camera.fov) / Math.max(0.05, camera.position.length() - 2)      // for one Earth radius, which is 2 in the scene
    const halvings = Math.log2(pixels * DASH / ECLIPSE_STYLE.contours.dashPixels), whole = Math.floor(halvings)
    shadowMaterial.uniforms.uDashTimes.value = 2 ** whole
    shadowMaterial.uniforms.uDashMix.value = THREE.MathUtils.smoothstep(halvings - whole, 0.35, 0.65)
  }
  group.add(shadow)

  const bands = new Map()       // eclipse id → band mesh
  const pending = new Map()     // eclipse id → idle callback handle
  let paper = 0                 // 0 colour mode, 1 Paper Mode, and the way between the two
  let activeId = null
  let countedFor = null         // the eclipse that the dashes are counted for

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
    const u = mesh.material.uniforms
    u.uColour.value.setHex(s.colour)
    u.uOpacity.value = THREE.MathUtils.lerp(s.opacity, s.opacityPaper, paper)
    u.uAhead.value = s.ahead
    u.uChange.value = s.changeMinutes
  }

  /** Ribbon between the limits, with the end fade and the time the shadow is there. */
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
    const pos = [], fades = [], minutes = []
    for (let i = 0; i < n - 1; i++) {
      const a = north[i], b = south[i], c = north[i + 1], d = south[i + 1]
      if (!a || !b || !c || !d) continue
      const A = latLonToVector3(a.lat, a.lon, s.radius), B = latLonToVector3(b.lat, b.lon, s.radius)
      const C = latLonToVector3(c.lat, c.lon, s.radius), D = latLonToVector3(d.lat, d.lon, s.radius)
      pos.push(A.x, A.y, A.z, B.x, B.y, B.z, C.x, C.y, C.z, B.x, B.y, B.z, D.x, D.y, D.z, C.x, C.y, C.z)
      for (const k of [i, i, i + 1, i, i + 1, i + 1]) {
        fades.push(fade(k))
        minutes.push((central[k].time - firstMs) / 60e3)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geometry.setAttribute('fade', new THREE.Float32BufferAttribute(fades, 1))
    geometry.setAttribute('minutes', new THREE.Float32BufferAttribute(minutes, 1))
    const material = new THREE.ShaderMaterial({
      uniforms: { uColour: { value: new THREE.Color() }, uOpacity: { value: 0 }, uNow: { value: 0 }, uAhead: { value: 1 }, uChange: { value: 1 } },
      vertexShader: bandVertexShader,
      fragmentShader: bandFragmentShader,
      transparent: true, side: THREE.DoubleSide, depthWrite: false,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'eclipse-band'
    mesh.userData.firstMs = firstMs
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
    u.uCoreStrength.value = THREE.MathUtils.lerp(s.coreStrength, s.coreStrengthPaper, paper)
    u.uCoreWidth.value = s.coreWidth
    u.uContourCount.value = c.spacing > 0 ? 1 / c.spacing : 0
    u.uContourWidth.value = c.width
    u.uContourOpacity.value = THREE.MathUtils.lerp(c.opacity, c.opacityPaper, paper)
    u.uContourColour.value.setHex(c.colour)
    u.uDashInk.value = c.dashInk
  }

  /** How many dashes go round each line: as many as fit, so that they are as long on all of them. */
  function countDashes({ l1, l2 }) {
    const k = (l1 - l2) / (l1 + l2), { spacing } = ECLIPSE_STYLE.contours
    shadowMaterial.uniforms.uDashes.value.forEach((_, i, dashes) => {
      let near = 0, far = 1 + k      // how far the moon is from the sun on this line, in radii of the sun
      for (let n = 0; n < 20; n++) {
        const middle = (near + far) / 2
        if (discObscuration(k, middle) > i * spacing) near = middle
        else far = middle
      }
      dashes[i] = Math.max(1, Math.round(2 * Math.PI * far * (l1 + l2) / 2 / DASH))
    })
  }

  /**
   * @param {Date} time
   * @param {THREE.Vector3} sunDirection  unit vector towards the sub-solar point
   * @param {number} sunDeclination       degrees
   */
  function update(time, sunDirection, sunDeclination) {
    const eclipse = findActiveEclipse(time)
    activeId = eclipse ? eclipse.id : null
    for (const [id, mesh] of bands) {
      mesh.visible = id === activeId
      mesh.material.uniforms.uNow.value = (time.getTime() - mesh.userData.firstMs) / 60e3
    }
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
    if (countedFor !== eclipse.id) {
      countDashes(el)
      countedFor = eclipse.id
    }
    shadow.visible = true
  }

  /** From colour mode (0) to Paper Mode (1): all of it is dark in both, and lighter on paper. */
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
