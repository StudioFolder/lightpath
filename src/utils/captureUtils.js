import * as THREE from 'three'
import { latLonToVector3 } from './geoUtils'
import { setLabelsForCard } from './sceneUtils'

const WIDTH = 2160
const HEIGHT = 2880
const AIRPORT_DOTS_CAPTURE_MULTIPLIER = 1.0
const UNIT = 4.6      // pixels on the card for each pixel on screen, for the line and the labels

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

const logoCache = {}

export function preloadLogo(isBWMode) {
  const src = isBWMode ? '/lightpath-logo-black.png' : '/lightpath-logo-white.png'
  if (!logoCache[src]) {
    logoCache[src] = loadImage(src)
  }
  return logoCache[src]
}

/** @param {THREE.Scene} scene - its userData.showForCard comes from App.jsx */
export async function captureFlightImage(renderer, scene, flightData) {
  const { departure, arrival, distance } = flightData

  // --- Camera positioning (independent from interactive view) ---

  // Great-circle midpoint
  const lat1 = departure.lat * Math.PI / 180
  const lon1 = departure.lon * Math.PI / 180
  const lat2 = arrival.lat * Math.PI / 180
  const lon2 = arrival.lon * Math.PI / 180

  const angularDistance = Math.acos(
    Math.sin(lat1) * Math.sin(lat2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1)
  )

  const a = Math.sin(0.5 * angularDistance) / Math.sin(angularDistance)
  const b = Math.sin(0.5 * angularDistance) / Math.sin(angularDistance)

  const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2)
  const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2)
  const z = a * Math.sin(lat1) + b * Math.sin(lat2)

  const midLat = Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI
  const midLon = Math.atan2(y, x) * 180 / Math.PI

  // Camera distance for capture (portrait frame, FOV 75°)
  // Globe radius = 1.0
  let radius

  if (distance >= 10000) {
    // Very long flights: full earth in frame
    radius = 4.4
  } else if (distance >= 7500) {
    // Long flights: show the full globe with padding
    radius = 4.1
  } else if (distance >= 5000) {
    // Long flights: show the full globe with padding
    radius = 3.8
  } else if (distance >= 2000) {
    // Medium flights: interpolate between zoomed and full globe
    const t = (distance - 2000) / 3000
    radius = 3.2 + t * 0.6  // 3.2 at 2000km → 3.8 at 5000km
  } else if (distance >= 500) {
    // Short flights
    const t = (distance - 500) / 1500
    radius = 2.6 + t * 0.6  // 2.6 at 500km → 3.2 at 2000km
  } else {
    // Very short flights
    radius = 2.4
  }

  // Base position above midpoint
  const basePosition = latLonToVector3(midLat, midLon, radius)

  // South tilt — reduced at close zoom to avoid pushing airports out of frame
  let tiltDegrees
  if (distance >= 5000) {
    tiltDegrees = 5
  } else if (distance >= 3000) {
    tiltDegrees = 7
  } else if (distance >= 2000) {
    tiltDegrees = 4
  } else if (distance >= 1000) {
    tiltDegrees = 2
  } else {
    tiltDegrees = 0.5
  }
  const tiltAngle = tiltDegrees * Math.PI / 180
  const planeNormal = basePosition.clone().normalize()

  const south = new THREE.Vector3(0, -1, 0)
  const east = new THREE.Vector3().crossVectors(planeNormal, south).normalize()
  const actualSouth = new THREE.Vector3().crossVectors(east, planeNormal).normalize()

  const tiltedNormal = planeNormal.clone()
    .multiplyScalar(Math.cos(tiltAngle))
    .add(actualSouth.multiplyScalar(Math.sin(tiltAngle)))
    .normalize()

  const targetPosition = tiltedNormal.multiplyScalar(radius)

  // Create capture camera (FOV 75, portrait aspect)
  const captureCamera = new THREE.PerspectiveCamera(75, WIDTH / HEIGHT, 0.01, 1000)
  captureCamera.position.copy(targetPosition)
  captureCamera.lookAt(0, 0, 0)

  // --- Render to canvas at capture resolution ---
  // Save renderer state
  const savedWidth = renderer.domElement.width
  const savedHeight = renderer.domElement.height
  const savedPixelRatio = renderer.getPixelRatio()

  // Resize renderer to capture resolution (false = don't update CSS, invisible to user)
  renderer.setPixelRatio(1)
  renderer.setSize(WIDTH, HEIGHT, false)

  scene.userData.showForCard(captureCamera, 2 * Math.tan(captureCamera.fov / 2 * Math.PI / 180) / HEIGHT * UNIT)

  // Scale airport dots layer for high-res capture
  const airportDots = scene.getObjectByName('airportDots')
  const majorAirports = scene.getObjectByName('majorAirports')
  const scaleFactor = HEIGHT / (savedHeight / savedPixelRatio)
  let savedPointSize = null
  majorAirports?.userData.showForCard(scaleFactor)
  if (airportDots && airportDots.material) {
    savedPointSize = airportDots.material.size
    airportDots.material.size = airportDots.userData.cardSize * scaleFactor * AIRPORT_DOTS_CAPTURE_MULTIPLIER
    airportDots.material.needsUpdate = true
  }

  setLabelsForCard(UNIT)

  // The sky may be dark for the moment on show. The next frame sets it again
  if (scene.userData.skyColor) scene.background.copy(scene.userData.skyColor)

  renderer.render(scene, captureCamera)

  setLabelsForCard(null)

  // Restore airport dots size
  majorAirports?.userData.showForCard(null)
  if (airportDots && savedPointSize !== null) {
    airportDots.material.size = savedPointSize
    airportDots.material.needsUpdate = true
  }

  // Copy rendered frame to a 2D canvas (same color pipeline as viewport — no conversion needed)
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')
  ctx.drawImage(renderer.domElement, 0, 0)

  // Restore renderer state (next animation frame re-renders the viewport normally)
  renderer.setPixelRatio(savedPixelRatio)
  renderer.setSize(savedWidth / savedPixelRatio, savedHeight / savedPixelRatio, false)

  return canvas
}
