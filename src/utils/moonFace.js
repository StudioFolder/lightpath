// What the moon looks like, in the sky (moon.js) and in the playback panel (MoonStat.jsx): two greys for
// its seas and its land, by day and by night, with a soft dusk between the two. All from 0 to 1.

const SCREEN = {
  day: [[0.590, 0.595, 0.610], [0.850, 0.855, 0.870]],
  night: [[0.085, 0.088, 0.094], [0.108, 0.111, 0.118]],
}
// The greys that the globe has there. Its day is a little darker, to stand out from the paper
const PAPER = {
  day: [[0.740, 0.740, 0.740], [0.890, 0.890, 0.890]],
  night: [[0.290, 0.290, 0.290], [0.335, 0.335, 0.335]],
}
const LAND = [0.62, 0.72]        // where the map goes from sea to land, in its brightness
const DUSK = [-0.10, 0.36]       // from night to day, by how high the sun is: 0 at the horizon, 1 overhead
const BLUR = 2.4                 // the map is halved so many times first, which leaves the small shapes out

const list = (values) => values.map(value => value.toFixed(3)).join(', ')

/** The same as paint() below, for a shader. */
export const MOON_FACE = `
  vec3 moonFace(float brightness, float sun, bool isPaper) {
    float land = smoothstep(${list(LAND)}, brightness), day = smoothstep(${list(DUSK)}, sun);
    return isPaper
      ? mix(mix(vec3(${list(PAPER.night[0])}), vec3(${list(PAPER.night[1])}), land), mix(vec3(${list(PAPER.day[0])}), vec3(${list(PAPER.day[1])}), land), day)
      : mix(mix(vec3(${list(SCREEN.night[0])}), vec3(${list(SCREEN.night[1])}), land), mix(vec3(${list(SCREEN.day[0])}), vec3(${list(SCREEN.day[1])}), land), day);
  }
`
export const MOON_BLUR = BLUR

const MAP = Math.round(256 / 2 ** BLUR)
let map = null
/** The brightness of the near side, MAP by MAP, from the top left. */
const loadMap = () => map ??= new Promise((resolve, reject) => {
  const image = new Image()
  image.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = MAP
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, MAP, MAP)
    resolve(context.getImageData(0, 0, MAP, MAP).data.filter((_, i) => i % 4 === 0))
  }
  image.onerror = () => { map = null; reject(new Error('The map of the moon has not loaded')) }
  image.src = '/moon.webp'
})

// Around the lit part, in the panel only, as the sky has an air of its own. Paper Mode has no glows
const GLOW = { strength: 0.3, reach: 0.2, colour: [0.86, 0.90, 1] }      // reach: in radii of the moon
const GRID = 16                  // places across the moon that it comes from

const smoothstep = (from, to, x) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t) }
const mix = (a, b, t) => a + (b - a) * t

/** How wide the picture is, in widths of the moon: there is room for the glow around it. */
export const MOON_ROOM = 1.6

/**
 * The moon as seen from the ground with its north up, in the middle of a canvas.
 *
 * @param {HTMLCanvasElement} canvas - its width and height are those of the picture, in pixels
 * @param {number} phase - 0 at new moon, 0.5 at full moon
 * @param {boolean} isPaper
 */
export async function paintMoon(canvas, phase, isPaper) {
  const brightness = await loadMap()
  const brightnessAt = (x, y) => {
    const column = Math.min(MAP - 1.001, Math.max(0, (x * 0.498 + 0.5) * MAP - 0.5)), row = Math.min(MAP - 1.001, Math.max(0, (0.5 - y * 0.498) * MAP - 0.5))
    const i = Math.floor(row) * MAP + Math.floor(column), right = column % 1, down = row % 1
    return mix(mix(brightness[i], brightness[i + 1], right), mix(brightness[i + MAP], brightness[i + MAP + 1], right), down) / 255
  }
  const { width, height } = canvas, context = canvas.getContext('2d'), picture = context.createImageData(width, height)
  const { day, night } = isPaper ? PAPER : SCREEN
  const towards = { x: Math.sin(2 * Math.PI * phase), z: -Math.cos(2 * Math.PI * phase) }      // the sun, from the moon: to the right, and to us
  const radius = width / 2 / MOON_ROOM
  const litAt = (x, y) => smoothstep(...DUSK, x * towards.x + Math.sqrt(Math.max(0, 1 - x * x - y * y)) * towards.z)

  const lights = []
  if (!isPaper) {
    for (let k = 0; k < GRID * GRID; k++) {
      const x = (k % GRID + 0.5) / GRID * 2 - 1, y = (Math.floor(k / GRID) + 0.5) / GRID * 2 - 1, lit = Math.hypot(x, y) < 1 ? litAt(x, y) : 0
      if (lit > 0) lights.push({ x, y, lit })
    }
  }
  const spread = 2 * GLOW.reach ** 2, share = 4 / GRID ** 2 / (Math.PI * spread)
  const glowAt = (x, y) => GLOW.strength * share * lights.reduce((sum, light) => sum + light.lit * Math.exp(-((x - light.x) ** 2 + (y - light.y) ** 2) / spread), 0)

  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let x = (i + 0.5 - width / 2) / radius, y = (height / 2 - j - 0.5) / radius
      const r = Math.hypot(x, y), shown = smoothstep(1 + 0.5 / radius, 1 - 1 / radius, r), at = (j * width + i) * 4
      const glow = shown < 1 ? glowAt(x, y) * (1 - shown) * smoothstep(MOON_ROOM, 1, r) : 0, alpha = shown + glow
      if (alpha === 0) continue
      const inside = Math.max(1, r * 1.002)
      x /= inside; y /= inside
      const land = smoothstep(...LAND, brightnessAt(x, y)), lit = litAt(x, y)
      for (let c = 0; c < 3; c++) {
        const face = mix(mix(night[0][c], night[1][c], land), mix(day[0][c], day[1][c], land), lit)
        picture.data[at + c] = 255 * (face * shown + GLOW.colour[c] * glow) / alpha
      }
      picture.data[at + 3] = 255 * alpha
    }
  }
  context.putImageData(picture, 0, 0)
}
