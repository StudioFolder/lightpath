import * as THREE from 'three'

/**
 * Calculate scale parameters based on flight distance.
 * Returns camera radius and a general scale factor for visual elements.
 * Flights over 2,000 km use default scale. Below that, elements
 * progressively shrink and camera zooms closer.
 * 
 * @param {number} distanceKm - Flight distance in kilometers
 * @returns {{ cameraRadius: number, scaleFactor: number }}
 */
export function getFlightScale(distanceKm) {
  const d = Math.max(200, distanceKm)
  
  let cameraRadius, scaleFactor
  
  if (d >= 2000) {
    cameraRadius = 3.5
    scaleFactor = 1.0
  } else if (d >= 1000) {
    const t = (d - 1000) / 1000
    cameraRadius = 2.7 + t * 0.6
    scaleFactor = 0.7 + t * 0.3
  } else if (d >= 500) {
    const t = (d - 500) / 500
    cameraRadius = 2.4 + t * 0.4
    scaleFactor = 0.5 + t * 0.2
  } else {
    const t = Math.max(0, (d - 200) / 300)
    cameraRadius = 2.3 + t * 0.2
    scaleFactor = 0.4 + t * 0.1
  }
  
  // Compensate for closer camera making elements appear larger
  const defaultRadius = 3.5
  const cameraCompensation = cameraRadius / defaultRadius
  scaleFactor *= cameraCompensation
  
  return { cameraRadius, scaleFactor }
}

/**
 * Calculate a viewport-based scale factor to prevent 3D elements
 * (labels, tubes, plane icon) from growing too large on wide screens.
 * Returns 1.0 at or below the reference width, and progressively
 * smaller values above it.
 * 
 * @param {number} windowWidth - Current window inner width in pixels
 * @param {number} [referenceWidth=1440] - Width at which scale is 1.0
 * @returns {number} Scale multiplier (0 < value <= 1.0)
 */
export function getViewportScale(windowWidth, referenceWidth = 1440) {
  return Math.min(1.0, referenceWidth / windowWidth)
}

/**
 * Convert geographic coordinates (latitude, longitude) to a Three.js 3D vector.
 * Uses the app's coordinate convention: Y-up, negative X at 0° longitude.
 * 
 * @param {number} lat - Latitude in degrees (-90 to 90)
 * @param {number} lon - Longitude in degrees (-180 to 180)
 * @param {number} radius - Distance from origin (Earth radius in scene units)
 * @returns {THREE.Vector3} Position in 3D space
 */
export function latLonToVector3(lat, lon, radius) {
  const phi = (90 - lat) * (Math.PI / 180)
  const theta = (lon + 180) * (Math.PI / 180)
  
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  )
}

// An estimated flight flies all the way at cruising speed, with this added for climbing,
// descending and lining up with the runway. Wind and detours are left out.
const CRUISE_SPEED_KMH = 850
const CLIMB_AND_DESCENT_HOURS = 25 / 60

/** Great circle distance between two places, in km. */
export function distanceKm(from, to) {
  return latLonToVector3(from.lat, from.lon, 1).angleTo(latLonToVector3(to.lat, to.lon, 1)) * 6371
}

/** How long a flight of this length is estimated to spend in the air. */
export function estimateFlightHours(km) {
  return CLIMB_AND_DESCENT_HOURS + km / CRUISE_SPEED_KMH
}

// ---------- the globe in the picture ----------

/** Half the height of what a camera sees, at distance 1. */
export const slopeOf = (fov) => Math.tan(fov / 2 * Math.PI / 180)
/** How large the globe is: its radius on screen, against half the height of the screen. */
export const sizeOnScreen = (distance, fov) => 2 / Math.sqrt(distance * distance - 4) / slopeOf(fov)
/** The camera's distance from the centre for that size. */
export const distanceFor = (size, fov) => Math.hypot(2, 2 / size / slopeOf(fov))
/** What the camera must see for that size, in degrees. */
export const fovFor = (size, distance) => 2 * Math.atan(2 / Math.sqrt(distance * distance - 4) / size) * 180 / Math.PI

/** Half the width of the whole globe in the opening flights, in pixels. Nowhere is it smaller. */
export const halfOnScreen = (width, height) => Math.min(0.45 * height, 0.46 * width)
