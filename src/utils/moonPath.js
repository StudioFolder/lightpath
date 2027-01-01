import * as THREE from 'three'
import { SPOTLIGHT, createSpotlight } from './spotlight.js'

// When the moon can be seen from the plane, and from which side: a line beside the path, on the
// moon's side, with a glow as strong as the moon is easy to see and bright. In Paper Mode the glow
// is a white band in five widths. Used by the searched flights and by the opening flights.

// Tuned on long flights (scale 1); on shorter ones everything scales with the flight
const OFFSET = 0.035
const GLOW_WIDTH = 0.020
const GLOW_FALLOFF = 2.30
const GLOW_STRENGTH = 2.00
const GLOW_COLOUR = 0xd9dde4

// Paper Mode: solid, with hard edges. Below the floor there is only a thin line; above it, equal
// steps of brightness become widths between the narrowest and the widest
const STEPS = 5
const FLOOR = 0.1
const NARROWEST = 0.003         // half the width
const WIDEST = 0.014
const levelOf = (light) => light < FLOOR ? 0 : Math.min(STEPS, 1 + Math.floor((light - FLOOR) / ((0.9 - FLOOR) / STEPS)))
const halfWidthOf = (level) => level === 0 ? 0 : NARROWEST + (WIDEST - NARROWEST) * (level - 1) / (STEPS - 1)

const SMOOTHING = 7             // points on each side; for real flights, whose path is less even

const VERTEX = `
  attribute vec3 heading; attribute float side; attribute float light; attribute float halfWidth; attribute float along;
  varying float vLight; varying float vAcross; varying float vAlong;
  void main() {
    vec4 place = modelMatrix * vec4(position, 1.0);
    vec3 right = normalize(cross(normalize(mat3(modelMatrix) * heading), normalize(cameraPosition - place.xyz)));
    vLight = light; vAcross = side; vAlong = along;
    gl_Position = projectionMatrix * viewMatrix * vec4(place.xyz + right * side * halfWidth, 1.0);
  }
`
const GLOW_FRAGMENT = `${SPOTLIGHT}
  uniform vec3 uColour; uniform float uOpacity;
  varying float vLight; varying float vAcross; varying float vAlong;
  void main() {
    float a = pow(1.0 - abs(vAcross), ${GLOW_FALLOFF.toFixed(2)}) * vLight * ${GLOW_STRENGTH.toFixed(2)} * uOpacity * dimmed(vAlong);
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColour, a);
  }
`
const BAND_FRAGMENT = `${SPOTLIGHT}
  uniform float uOpacity; varying float vAlong;
  void main() { gl_FragColor = vec4(vec3(1.0), uOpacity * dimmed(vAlong)); }
`
const LINE_VERTEX = `
  attribute float alpha; attribute float along;
  varying float vAlpha; varying float vAlong;
  void main() { vAlpha = alpha; vAlong = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const LINE_FRAGMENT = `${SPOTLIGHT}
  uniform float uOpacity; varying float vAlpha; varying float vAlong;
  void main() { gl_FragColor = vec4(vec3(1.0), vAlpha * uOpacity * dimmed(vAlong)); }
`

/** The stretches of the flight with the moon in sight on one side. */
function findStretches(perPoint) {
  const stretches = []
  let current = null
  perPoint.forEach(({ visible, side }, i) => {
    if (!visible || !side) current = null
    else if (current?.side === side) current.last = i
    else stretches.push(current = { side, first: i, last: i })
  })
  return stretches.filter(({ first, last }) => last > first)
}

/** A strip that always faces the camera. Rows are { point, heading, light, halfWidth, along }. */
function createStrip(rows, fragmentShader, spot, options) {
  const position = [], heading = [], side = [], light = [], halfWidth = [], along = [], index = []
  rows.forEach((row, i) => {
    for (const s of [-1, 1]) {
      position.push(...row.point); heading.push(...row.heading)
      side.push(s); light.push(row.light); halfWidth.push(row.halfWidth); along.push(row.along)
    }
    if (i < rows.length - 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  })
  const geometry = new THREE.BufferGeometry()
  const set = (name, values, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size))
  set('position', position, 3); set('heading', heading, 3); set('side', side, 1); set('light', light, 1); set('halfWidth', halfWidth, 1); set('along', along, 1)
  geometry.setIndex(index)
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 1 }, uColour: { value: new THREE.Color(GLOW_COLOUR) }, ...spot },
    vertexShader: VERTEX, fragmentShader, transparent: true, side: THREE.DoubleSide, ...options,
  }))
}

/** A hairline whose opacity changes along the way. */
function createLine(points, opacities, shares, spot) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points)
  geometry.setAttribute('alpha', new THREE.Float32BufferAttribute(opacities, 1))
  geometry.setAttribute('along', new THREE.Float32BufferAttribute(shares, 1))
  return new THREE.Line(geometry, new THREE.ShaderMaterial({ uniforms: { uOpacity: { value: 1 }, ...spot }, vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT, transparent: true }))
}

/**
 * @param {object} options
 * @param {Array} options.perPoint - of computeMoonSummary: samples evenly spaced along the path
 * @param {(share: number) => THREE.Vector3} options.pointAt - on the path, 0 to 1
 * @param {(share: number) => THREE.Vector3} options.headingAt
 * @param {number} options.scale
 * @param {boolean} [options.isReal] - a path that was flown, not an estimate
 * @param {object} [options.spot] - uniforms of createSpotlight, shared with the path
 */
export function createMoonPath({ perPoint, pointAt, headingAt, scale, isReal = false, spot = createSpotlight() }) {
  const group = new THREE.Group()
  group.name = 'moon-path'
  const parts = []
  const shareOf = (i) => i / (perPoint.length - 1)

  for (const { side, first, last } of findStretches(perPoint)) {
    const samples = perPoint.slice(first, last + 1), shares = samples.map((_, i) => shareOf(first + i))
    let points = samples.map((_, i) => {
      const point = pointAt(shareOf(first + i)), up = point.clone().normalize()
      const right = headingAt(shareOf(first + i)).normalize().cross(up).normalize()
      return point.clone().addScaledVector(right, (side === 'right' ? 1 : -1) * OFFSET * scale)
    })
    if (isReal) {
      points = points.map((_, i) => {
        const near = points.slice(Math.max(0, i - SMOOTHING), i + SMOOTHING + 1)
        return near.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(near.length)
      })
    }

    const rows = points.map((point, i) => ({
      point, heading: points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]).normalize(),
      light: samples[i].viewability * samples[i].brightness, halfWidth: GLOW_WIDTH * scale, along: shares[i],
    }))
    const levels = rows.map(({ light }) => levelOf(light))
    const bandRows = rows.flatMap((row, i) => {      // where the width changes there are two rows, for a hard step
      const withLevel = (level) => ({ ...row, halfWidth: halfWidthOf(level) * scale })
      return i > 0 && levels[i] !== levels[i - 1] ? [withLevel(levels[i - 1]), withLevel(levels[i])] : [withLevel(levels[i])]
    })

    const add = (mesh, isPaper) => {
      group.add(mesh)
      parts.push({ mesh, isPaper, from: shareOf(first), to: shareOf(last) })
    }
    add(createLine(points, samples.map(({ viewability }) => viewability), shares, spot), false)
    add(createStrip(rows, GLOW_FRAGMENT, spot, { blending: THREE.AdditiveBlending, depthWrite: false }), false)
    add(createLine(points, samples.map(({ viewability }, i) => levels[i] === 0 ? viewability * 0.8 : 0), shares, spot), true)
    add(createStrip(bandRows, BAND_FRAGMENT, spot), true)
  }

  return {
    group,

    /**
     * @param {number} progress - 0 to 1: how much of the path to show, from the departure on
     * @param {boolean} isPaper
     * @param {number} [opacity]
     */
    show(progress, isPaper, opacity = 1) {
      for (const { mesh, isPaper: isForPaper, from, to } of parts) {
        mesh.visible = isForPaper === isPaper && progress > from && opacity > 0
        if (!mesh.visible) continue
        const share = Math.min(1, (progress - from) / (to - from)), { index, attributes } = mesh.geometry
        mesh.geometry.setDrawRange(0, share === 1 ? Infinity : index ? Math.floor(share * index.count / 6) * 6 : Math.ceil(share * attributes.position.count))
        mesh.material.uniforms.uOpacity.value = opacity
      }
    },

    dispose() {
      group.removeFromParent()
      for (const { mesh } of parts) { mesh.geometry.dispose(); mesh.material.dispose() }
    },
  }
}
