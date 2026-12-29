import * as THREE from 'three'
import { latLonToVector3, distanceKm, getFlightScale } from './geoUtils.js'
import { createAirportLabel, labelSides } from './sceneUtils.js'

// The estimated route between the two airports of the Route panel, on the globe before Start is
// pressed. It has the same thin line, dots and labels as a flight that hasn't been played yet, so
// nothing seems to change when the flight takes its place.

/**
 * @param {{ departure: object, arrival: object, departureCode: string, arrivalCode: string, isBW: boolean, isMobile: boolean, viewportScale: number }} options
 */
export function createRoutePreview({ departure, arrival, departureCode, arrivalCode, isBW, isMobile, viewportScale }) {
  const group = new THREE.Group()
  group.name = 'route-preview'

  const distance = distanceKm(departure, arrival)
  const scale = getFlightScale(distance).scaleFactor * viewportScale

  const start = latLonToVector3(departure.lat, departure.lon, 1), end = latLonToVector3(arrival.lat, arrival.lon, 1)
  const angle = start.angleTo(end), count = 100
  const points = Array.from({ length: count + 1 }, (_, i) => start.clone()
    .multiplyScalar(Math.sin((1 - i / count) * angle)).addScaledVector(end, Math.sin(i / count * angle)).normalize().multiplyScalar(2.01))

  const line = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), count, 0.002 * scale, 12, false),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }),
  )
  group.add(line)

  const dotGeometry = new THREE.SphereGeometry(0.01 * scale, 16, 16)
  const dots = [points[0], points[count]].map(point => {
    const dot = new THREE.Mesh(dotGeometry, new THREE.MeshBasicMaterial({ transparent: true }))
    dot.position.copy(point)
    group.add(dot)
    return dot
  })

  let labels = [], request = 0, isDisposed = false
  let drawn = 0, opacity = 1

  const show = () => {
    line.geometry.setDrawRange(0, Math.floor(drawn * count) * 12 * 6)      // 12 sides, two triangles each
    line.material.opacity = 0.3 * opacity
    // The departure is there from the start, the arrival when the line gets there
    const shares = [opacity, opacity * Math.max(0, (drawn - 0.85) / 0.15)]
    dots.forEach((dot, i) => { dot.material.opacity = shares[i] })
    labels.forEach((label, i) => { label.material.opacity = shares[i] })
  }

  const removeLabels = () => labels.forEach(label => { label.removeFromParent(); label.material.map.dispose(); label.material.dispose() })

  const preview = {
    group, distance,

    /** 0 to 1: how much of the line is drawn, from the departure on. */
    draw(share) { drawn = share; show() },
    setOpacity(value) { opacity = value; show() },

    async setPaper(isPaper) {
      const current = ++request
      dots.forEach(dot => dot.material.color.setHex(isPaper ? 0x1a1a1a : 0xe0e0e0))
      const { isDepartureSouth, isArrivalSouth } = labelSides(departure, arrival)
      const made = await Promise.all([
        createAirportLabel({ code: departureCode, lat: departure.lat, lon: departure.lon, type: 'departure', isSouth: isDepartureSouth, isBW: isPaper, isMobile, scale }),
        createAirportLabel({ code: arrivalCode, lat: arrival.lat, lon: arrival.lon, type: 'arrival', isSouth: isArrivalSouth, isBW: isPaper, isMobile, scale }),
      ])
      if (isDisposed || current !== request) return
      removeLabels()
      labels = made
      labels.forEach(label => group.add(label))
      show()
    },

    dispose() {
      isDisposed = true
      group.removeFromParent()
      removeLabels()
      line.geometry.dispose(); line.material.dispose(); dotGeometry.dispose()
      dots.forEach(dot => dot.material.dispose())
    },
  }
  preview.setPaper(isBW)
  show()
  return preview
}
