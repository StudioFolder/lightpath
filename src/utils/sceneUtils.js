import * as THREE from 'three'
import { latLonToVector3 } from './geoUtils.js'

/**
 * Create a canvas texture for an airport label (departure or arrival).
 * Returns a Promise that resolves with the texture once the icon loads.
 * 
 * @param {string} code - Airport IATA code (e.g., "MXP")
 * @param {string} iconSrc - Path to the icon SVG
 * @param {boolean} isBW - Whether to use BW mode colors
 * @returns {Promise<THREE.CanvasTexture>}
 */
export function createAirportLabelTexture(code, iconSrc, isBW = false) {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    canvas.width = 600
    canvas.height = 220

    const icon = new Image()
    icon.onload = () => {
      // Three letters fit; a city's name may need a wider label
      const font = 'bold 112px system-ui, -apple-system, sans-serif'
      context.font = font
      canvas.width = Math.max(600, Math.round(context.measureText(code).width) + 300)

      // Draw rounded rectangle background
      const radius = 128
      context.fillStyle = isBW ? '#f0f0f0' : '#0c0c0c'
      context.beginPath()
      context.moveTo(radius, 0)
      context.lineTo(canvas.width - radius, 0)
      context.quadraticCurveTo(canvas.width, 0, canvas.width, radius)
      context.lineTo(canvas.width, canvas.height - radius)
      context.quadraticCurveTo(canvas.width, canvas.height, canvas.width - radius, canvas.height)
      context.lineTo(radius, canvas.height)
      context.quadraticCurveTo(0, canvas.height, 0, canvas.height - radius)
      context.lineTo(0, radius)
      context.quadraticCurveTo(0, 0, radius, 0)
      context.closePath()
      context.fill()

      // Layout: icon + gap + text, centered
      context.font = font
      const textWidth = context.measureText(code).width
      const iconSize = 96
      const gap = 56
      const totalWidth = iconSize + gap + textWidth
      const startX = (canvas.width - totalWidth) / 2

      // Draw icon
      const iconY = (canvas.height - iconSize) / 2 - 1
      context.drawImage(icon, startX, iconY, iconSize, iconSize)

      // Draw text
      context.fillStyle = isBW ? '#1a1a1a' : '#ffffff'
      context.textAlign = 'left'
      context.textBaseline = 'middle'
      context.fillText(code, startX + iconSize + gap, canvas.height / 2)

      resolve(new THREE.CanvasTexture(canvas))
    }
    icon.src = iconSrc
  })
}

/**
 * Create a canvas texture for a transition label (sunrise/sunset time marker).
 * Returns a Promise that resolves with the texture once the icon loads.
 * 
 * @param {string} timeText - Display time (e.g., "2h 15m")
 * @param {string} transitionType - 'sunrise' or 'sunset'
 * @param {boolean} isBW - Whether to use BW mode colors
 * @returns {Promise<THREE.CanvasTexture>}
 */
export function createTransitionLabelTexture(timeText, transitionType, isBW) {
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

/** A label with an icon and a few letters, always facing the camera. */
export async function createTextSprite(text, iconSrc, isBW = false) {
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: await createAirportLabelTexture(text, iconSrc, isBW) }))
}

/**
 * The label of an airport on the globe, a little north or south of its dot.
 *
 * @param {{ code: string, lat: number, lon: number, type: 'departure' | 'arrival', isSouth: boolean, isBW: boolean, isMobile: boolean, scale: number }} options
 * @returns {Promise<THREE.Sprite>}
 */
export async function createAirportLabel({ code, lat, lon, type, isSouth, isBW, isMobile, scale }) {
  const label = await createTextSprite(code, `/${type}-icon${isBW ? '-bw' : ''}.svg`, isBW)
  label.scale.set((isMobile ? 0.22 : 0.20) * scale, (isMobile ? 0.08 : 0.07) * scale, 1)

  const base = latLonToVector3(lat, lon, 2.05)
  const aside = latLonToVector3(isSouth ? lat - 0.5 : lat + 0.5, lon, 2.05).sub(base).normalize()
  label.position.copy(base).addScaledVector(aside, (isSouth ? 0.075 : 0.06) * scale)
  label.userData = { code, lat, lon, type }
  return label
}

/** Which side of its dot each label goes on a great circle route: away from the line. */
export function labelSides(departure, arrival) {
  const latDiff = arrival.lat - departure.lat
  const isEastWest = Math.abs(latDiff) < Math.abs(arrival.lon - departure.lon) * 0.3
  return { isDepartureSouth: isEastWest || latDiff > 0, isArrivalSouth: isEastWest || latDiff < 0 }
}
