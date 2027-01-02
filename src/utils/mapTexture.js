import * as THREE from 'three'

// The large maps of the globe, 8,192 pixels wide and more. Unpacking one takes a tenth of a second on a
// fast computer, and the relief six times that. Left to itself the browser does it when the map is first
// drawn, and the page stands still meanwhile. Here it happens in the background, one map at a time in the
// order they are asked for, so that a phone never holds more than one of them unpacked. Only copying it
// to the GPU still takes a moment. Where the browser can't do that, all goes as it would have.
//
// They are greyscale, so they are stored on the GPU as one channel (RedFormat) instead of four: same
// image, a quarter of the memory. Reading one in a shader gives (value, 0, 0), hence .r there.

const WIDTH = 8192            // of the smallest of them
let queue = Promise.resolve()

// Safari before 17 takes the wish to turn a picture over, and ignores it: the globe would be upside down.
// Tried out on a picture of two pixels, white over black
const TWO_PIXELS = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAAAAAC86un7AAAADElEQVR42mP4z8AAAAMBAQD3A0FDAAAAAElFTkSuQmCC'
const UNPACKED = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
let turnsOver = null
const canTurnOver = () => turnsOver ??= (async () => {
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(TWO_PIXELS), letter => letter.charCodeAt(0))], { type: 'image/png' }), UNPACKED)
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 2
  const context = canvas.getContext('2d')
  context.drawImage(picture, 0, 0)
  const [top, , , , bottom] = context.getImageData(0, 0, 1, 2).data
  return top < 64 && bottom > 192
})().catch(() => false)

async function unpack(file, isInBackground) {
  if (isInBackground && await canTurnOver()) {
    try { return await createImageBitmap(file, UNPACKED) } catch { /* it may still work the usual way */ }
  }
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try {
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('Not an image that this browser can read')) })
  } finally {
    URL.revokeObjectURL(image.src)
  }
  return image
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {string[]} files - the same map in several formats, the best one first
 * @param {() => void} [onLoad] - when it is on the GPU
 * @param {boolean} [waits] - for the maps asked for before it. Without waiting all is there sooner, but two are unpacked at once
 * @returns {THREE.Texture} empty until then
 */
export function loadMap(renderer, files, onLoad, waits = true) {
  const texture = new THREE.Texture()
  texture.format = THREE.RedFormat
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  let isGone = false

  const load = async (previous) => {
    let problem
    for (const name of files) {
      try {
        const response = await fetch(name, { priority: 'low' })      // like any picture: the data goes first
        if (!response.ok) throw new Error(`${name}: ${response.status}`)
        const file = await response.blob()
        await previous
        if (isGone) return
        // A card that can't hold it whole gets it from three.js, made smaller, and only the usual way
        const picture = await unpack(file, renderer.capabilities.maxTextureSize >= WIDTH)
        const isBitmap = !(picture instanceof HTMLImageElement)
        if (!isGone) {
          texture.image = picture
          texture.flipY = !isBitmap
          texture.needsUpdate = true
          renderer.initTexture(texture)
        }
        if (isBitmap) {      // the GPU has its own copy now
          picture.close()
          texture.image = null
        }
        if (!isGone) onLoad?.()
        return
      } catch (error) {
        problem = error
      }
    }
    console.error(`Error loading ${files[0]}:`, problem)
  }

  const start = () => {
    if (waits) queue = load(queue)
    else load()
  }
  start()
  // A phone can take the GPU away from a page in the background. What was on it has to be loaded again
  renderer.domElement.addEventListener('webglcontextrestored', start)
  texture.addEventListener('dispose', () => {
    isGone = true
    renderer.domElement.removeEventListener('webglcontextrestored', start)
  })
  return texture
}
