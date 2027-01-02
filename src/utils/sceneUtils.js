import * as THREE from 'three'

// The labels on the globe: the two airports, and the times of sunsets and sunrises. The opening
// flights, the estimated route, the flights that are searched and the share card all use these,
// and the airport that is pointed at.
//
// An airport's label is a small pill of the same glass as the search panel, always the same size on screen. It
// is drawn in the scene and not in HTML, so it can't lag behind the globe, and it is on the share
// card too. The glass is what has been drawn so far, blurred: these labels come after everything else.

// ---------- sizes, in CSS pixels ----------

const TALL = 20
const TEXT = 11
const ICON = 10
const PADDING = 9               // at the two ends
const SPACE = 5                 // between the text and the icon
const GAP = 9                   // from the point on the globe to the label
const MARGIN = 12               // from the edge of the share card
export const LABEL = { width: 56, height: TALL, gap: GAP }      // with a code of three letters
const SHADOW = 12               // how far the shadow goes
const DETAIL = 4                // text is drawn this many times larger, for sharp screens and the share card
const FONT = `${TEXT * DETAIL}px ABCRepro, system-ui, -apple-system, sans-serif`

// ---------- the glass, as in App.css: .flight-input, and .bw-mode for Paper Mode ----------

const BLUR = 15
const TINT = 0.25

const paper = { value: 0 }
const behind = { value: null }
let lastRenderer = null, lastFrame = -1

/** 0 for the colour mode, 1 for Paper Mode, or anything in between. */
export function setLabelsPaper(value) { paper.value = value }

// For the share card: labels larger than on screen, and on top even when the globe hides their point
let card = null
/** @param {number | null} unit - pixels for each CSS pixel, null for the screen */
export function setLabelsForCard(unit) { card = unit }

/** Copies the picture so far, once for all the labels in it, with smaller versions of itself to blur it quickly. */
function lookBehind(renderer, { x: width, y: height }) {
  if (renderer === lastRenderer && renderer.info.render.frame === lastFrame) return
  lastRenderer = renderer
  lastFrame = renderer.info.render.frame

  const { image } = behind.value ?? {}
  if (image?.width !== width || image?.height !== height) {
    behind.value?.dispose()
    behind.value = new THREE.FramebufferTexture(width, height)
    behind.value.magFilter = THREE.LinearFilter
    behind.value.minFilter = THREE.LinearMipmapLinearFilter
  }
  renderer.copyFramebufferToTexture(behind.value)
  const gl = renderer.getContext()
  renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(behind.value).__webglTexture)
  gl.generateMipmap(gl.TEXTURE_2D)
  renderer.state.unbindTexture()
}

const VERTEX = `
  uniform vec3 uAway; uniform vec2 uHalf; uniform vec2 uScreen; uniform float uUnit; uniform float uIsCard;
  varying vec2 vAt; varying float vSeen;
  vec4 onScreen(vec3 place) { return projectionMatrix * viewMatrix * vec4(place, 1.0); }
  void main() {
    vec3 place = modelMatrix[3].xyz;
    vec4 a = onScreen(place), b = onScreen(place + uAway * 0.02);
    vec2 screen = uScreen / uUnit * 0.5;                          // in CSS pixels, from the middle
    vec2 point = a.xy / a.w * screen, way = b.xy / b.w * screen - point;
    way = length(way) > 0.0001 ? normalize(way) : vec2(0.0, -1.0);

    // Beside its point, on the side it is told, also where the screen ends: on a globe that moves, a label that
    // stays in the picture would go around its point. Only on the share card it moves in, and below its point
    vec2 aside = way * (uHalf + ${GAP}.0), reach = max(screen - uHalf - ${MARGIN}.0, 0.0);
    float inwards = clamp(point.x + aside.x, -reach.x, reach.x) - point.x - aside.x;
    inwards = clamp(inwards, -2.0 * (uHalf.x + ${GAP}.0), 2.0 * (uHalf.x + ${GAP}.0)) * uIsCard;
    float below = mix(-1.0, 1.0, smoothstep(0.3, 0.5, way.y)) * (uHalf.y + ${GAP}.0);
    aside = vec2(aside.x + inwards, mix(aside.y, below, clamp(abs(inwards) / 12.0, 0.0, 1.0)));

    vAt = position.xy * (uHalf + ${SHADOW}.0);
    vSeen = max(uIsCard, smoothstep(0.0, 0.05, dot(normalize(cameraPosition - place), normalize(place))));      // goes with its point behind the globe
    gl_Position = a.w > 0.0 ? vec4((point + aside + vAt) / screen, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }
`
const FRAGMENT = `
  uniform sampler2D uInk; uniform sampler2D uBehind;
  uniform vec2 uHalf; uniform vec2 uScreen; uniform float uUnit; uniform float uOpacity; uniform float uPaper;
  varying vec2 vAt; varying float vSeen;

  /** Distance from the edge of the pill, less than 0 inside. */
  float pill(vec2 at) { return length(vec2(max(abs(at.x) - uHalf.x + uHalf.y, 0.0), at.y)) - uHalf.y; }

  vec3 blurred() {
    float wide = ${BLUR}.0 * uUnit, size = log2(max(1.0, wide * 0.6)), sum = 0.0;
    vec3 colour = vec3(0.0);
    for (int i = 0; i < 14; i++) {
      float share = (float(i) + 0.5) / 14.0, angle = float(i) * 2.39996;
      float weight = exp(-1.4 * share);
      vec2 at = gl_FragCoord.xy + vec2(cos(angle), sin(angle)) * sqrt(share) * wide * 1.67;
      colour += textureLod(uBehind, at / uScreen, size).rgb * weight;
      sum += weight;
    }
    return colour / sum;
  }

  void main() {
    float edge = 0.6 / uUnit, away = pill(vAt), inside = 1.0 - smoothstep(-edge, edge, away);
    float shown = uOpacity * vSeen;
    if (shown <= 0.001) discard;

    vec3 glass = vec3(0.0);
    if (inside > 0.0) {
      glass = mix(mix(blurred(), vec3(0.118), ${TINT}), vec3(0.961), 0.95 * uPaper);
      float line = 1.0 - smoothstep(0.5 - edge, 0.5 + edge, abs(away + 0.5));
      glass = mix(glass, vec3(0.196), 0.4 * line * uPaper);
    }
    float shade = mix(0.07, 0.04, uPaper) * (1.0 - smoothstep(-6.0, ${SHADOW - 4}.0, pill(vAt + vec2(0.0, 3.0))));

    vec2 on = vAt / uHalf * 0.5 + 0.5;
    float ink = texture2D(uInk, on).a;      // everywhere, also outside, where it is empty: read only inside, its edge came out as thin lines
    vec4 label = vec4(glass * inside, inside + shade * (1.0 - inside));
    ink *= mix(0.95, 0.9, uPaper);
    label = vec4(mix(label.rgb, vec3(mix(1.0, 0.08, uPaper)), ink), mix(label.a, 1.0, ink));
    gl_FragColor = label * shown;
  }
`

const icons = {}
const loadIcon = (name) => icons[name] ??= new Promise((resolve, reject) => {
  const icon = new Image()
  icon.onload = () => resolve(icon)
  icon.onerror = () => { delete icons[name]; reject(new Error(`No ${name} icon`)) }
  icon.src = `/${name}-icon.svg`
})

const square = new THREE.PlaneGeometry(2, 2)

/**
 * An airport's label. Set its material's opacity to fade it. userData.width is how wide it is, in CSS pixels.
 *
 * @param {object} options
 * @param {string} options.text
 * @param {'departure' | 'arrival'} [options.icon]
 * @param {THREE.Vector3} options.at - the point
 * @param {THREE.Vector3} options.away - which way from the point the label goes. It can be changed afterwards
 * @returns {Promise<THREE.Mesh>}
 */
export async function createLabel({ text, icon, at, away }) {
  const [image] = await Promise.all([icon && loadIcon(icon).catch(() => null), document.fonts?.load(FONT, text).catch(() => {})])

  const canvas = document.createElement('canvas'), context = canvas.getContext('2d')
  context.font = FONT
  const textWidth = context.measureText(text).width / DETAIL
  const before = icon ? ICON + SPACE : 0
  const width = Math.ceil((PADDING * 2 + before + textWidth) / 2) * 2
  canvas.width = width * DETAIL
  canvas.height = TALL * DETAIL
  context.scale(DETAIL, DETAIL)
  context.font = FONT.replace(`${TEXT * DETAIL}px`, `${TEXT}px`)
  context.fillStyle = '#fff'
  context.textBaseline = 'alphabetic'
  const left = (width - before - textWidth) / 2
  context.fillText(text, left + before, TALL / 2 + TEXT * 0.35)
  if (image) context.drawImage(image, left, (TALL - ICON) / 2, ICON, ICON)

  const ink = new THREE.CanvasTexture(canvas)
  const uniforms = {
    uInk: { value: ink }, uBehind: behind, uPaper: paper,
    uAway: { value: away }, uHalf: { value: new THREE.Vector2(width / 2, TALL / 2) },
    uScreen: { value: new THREE.Vector2(1, 1) }, uUnit: { value: 1 },
    uOpacity: { value: 1 }, uIsCard: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  })
  material.addEventListener('dispose', () => ink.dispose())

  const label = new THREE.Mesh(square, material)
  label.position.copy(at)
  label.renderOrder = 100
  label.frustumCulled = false
  label.userData.isLabel = true
  label.userData.width = width
  const toEye = new THREE.Vector3(), onScreen = new THREE.Vector3()
  label.onBeforeRender = (renderer, scene, camera) => {
    renderer.getDrawingBufferSize(uniforms.uScreen.value)
    uniforms.uUnit.value = card ?? renderer.getPixelRatio()
    uniforms.uIsCard.value = card ? 1 : 0
    uniforms.uOpacity.value = material.opacity
    // The copy costs time, so not for a label behind the globe or off the screen
    const isHidden = toEye.copy(camera.position).sub(label.position).dot(label.position) < 0
    const { x, y } = onScreen.copy(label.position).project(camera)
    if (card || !isHidden && Math.abs(x) < 1.5 && Math.abs(y) < 1.5) lookBehind(renderer, uniforms.uScreen.value)
  }
  return label
}

/**
 * The labels at the two ends of a route, each beyond its end, clear of the line.
 *
 * @param {THREE.Vector3[]} places - departure and arrival
 * @param {THREE.Vector3[]} ways - from each of them, away from the line
 * @param {string} from
 * @param {string} to
 * @returns {Promise<THREE.Mesh[]>}
 */
export function createEndLabels(places, ways, from, to) {
  return Promise.all([
    createLabel({ text: from, icon: 'departure', at: places[0], away: ways[0].clone().normalize() }),
    createLabel({ text: to, icon: 'arrival', at: places[1], away: ways[1].clone().normalize() }),
  ])
}

// ---------- the times of sunsets and sunrises: only text and an icon ----------

/**
 * Create a canvas texture for a transition label (sunrise/sunset time marker).
 * Returns a Promise that resolves with the texture once the icon loads.
 * 
 * @param {string} timeText - Display time (e.g., "2h 15m")
 * @param {string} transitionType - 'sunrise' or 'sunset'
 * @param {boolean} isBW - Whether to use BW mode colors
 * @returns {Promise<THREE.CanvasTexture>}
 */
function createTransitionLabelTexture(timeText, transitionType, isBW) {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    canvas.width = 480
    canvas.height = 160

    const iconSrc = transitionType === 'sunrise'
      ? (isBW ? '/sunrise-icon-bw.svg' : '/sunrise-icon.svg')
      : (isBW ? '/sunset-icon-bw.svg' : '/sunset-icon.svg')

    const icon = new Image()
    icon.onload = () => {
      context.fillStyle = isBW ? 'rgba(0, 0, 0, 0.9)' : 'rgba(255, 255, 255, 0.9)'
      context.font = '84px system-ui'

      const iconSize = 84
      const gap = 24
      const textWidth = context.measureText(timeText).width
      const totalWidth = iconSize + gap + textWidth
      const startX = (canvas.width - totalWidth) / 2

      // Draw text first
      context.textAlign = 'left'
      context.textBaseline = 'middle'
      context.fillText(timeText, startX, canvas.height / 2)

      // Draw icon after text
      const iconY = (canvas.height - iconSize) / 2 - 10
      const iconX = startX + textWidth + gap
      context.drawImage(icon, iconX, iconY, iconSize, iconSize)

      resolve(new THREE.CanvasTexture(canvas))
    }
    icon.src = iconSrc
  })
}

/** The time of a sunset or a sunrise, always facing the camera. */
export async function createTimeLabel(timeText, transitionType, isBW) {
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: await createTransitionLabelTexture(timeText, transitionType, isBW), transparent: true }))
}

// ---------- an eclipse: two lines of text ----------

const NOTE = { width: 130, height: 34, detail: 5 }      // CSS pixels, as it is drawn in flightScene.js

/** What an eclipse is like from the plane, always facing the camera. */
export function createEclipseLabel(title, times, isBW) {
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d'), ink = isBW ? '0, 0, 0' : '255, 255, 255'
  canvas.width = NOTE.width * NOTE.detail
  canvas.height = NOTE.height * NOTE.detail
  context.scale(NOTE.detail, NOTE.detail)
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillStyle = `rgba(${ink}, 0.95)`
  context.font = '500 11px system-ui'
  context.fillText(title, NOTE.width / 2, 10)
  context.fillStyle = `rgba(${ink}, 0.85)`
  context.font = '10px system-ui'
  context.fillText(times, NOTE.width / 2, 24)
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, opacity: 0 }))
  label.renderOrder = 4
  return label
}
