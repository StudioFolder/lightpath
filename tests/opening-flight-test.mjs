// Checks the flights that play when the site opens (src/utils/openingFlight.js): that each has
// something to show, that the camera and the sun move without jolts, also from one flight to the
// next, and that the plane stays in sight.
// Run with: node tests/opening-flight-test.mjs
import assert from 'node:assert/strict'

// Labels are drawn on a canvas, which Node doesn't have; they play no part here
globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class {}
console.warn = () => {}

const THREE = await import('three')
const { FLIGHTS, createDeck, createOpeningFlight, layOut } = await import('../src/utils/openingFlight.js')

const { latLonToVector3 } = await import('../src/utils/geoUtils.js')
const { moonAt } = await import('../src/utils/moon.js')
const { default: SunCalc } = await import('suncalc')
const { createSkyClock } = await import('../src/utils/skyClock.js')

const check = (name, test) => { test(); console.log(`  ok    ${name}`) }
const SCREENS = {
  'a laptop': { width: 1440, height: 820, panelBottom: 290 },
  'a large screen': { width: 1920, height: 1080, panelBottom: 290 },
  'a low window': { width: 1100, height: 600, panelBottom: 290 },
  'a phone': { width: 390, height: 664, panelBottom: 300 },
  'a small phone': { width: 375, height: 553, panelBottom: 300 },
}

FLIGHTS.forEach((flight, index) => {
  const name = `${flight.from.city} to ${flight.to.city}`
  const { changes, script } = layOut(flight)
  check(`${name} has a sunset and a sunrise`, () => {
    const types = changes.map(change => change.type)
    assert.ok(types.includes('sunset') && types.includes('sunrise'), types.join(', '))
  })

  for (const [where, screen] of Object.entries(SCREENS)) {
    // This flight, then the turn to the next one
    const FPS = where === 'a laptop' ? 60 : 15      // turning is the same on all
    const order = [index, (index + 1) % FLIGHTS.length]
    const opening = createOpeningFlight({ draw: () => order.shift() })
    opening.begin()
    const plane = opening.group.children.find(child => child.geometry?.type === 'PlaneGeometry')
    const camera = new THREE.PerspectiveCamera()
    const { width, height, panelBottom } = screen
    const turning = [], hidden = []      // the globe also turns to the next flight at the end, faster but from afar
    let before = null
    const clock = createSkyClock(), sunMoves = []      // degrees between two frames
    let sunBefore = null

    for (let i = 0; i < (script.length + 1) / 0.85 * FPS; i++) {
      if (FPS === 60) {
        const { latitude, longitude } = clock.at(opening.departure, opening.time, opening.departure, 1000 / FPS, opening.turnMs)
        const sun = latLonToVector3(latitude, longitude, 1)
        if (sunBefore) sunMoves.push(sunBefore.angleTo(sun) * 180 / Math.PI)
        sunBefore = sun
      }
      opening.update(1000 / FPS, false, screen)
      const { position, quaternion, fov, centreY } = opening.pose
      if (before) turning.push(before.angleTo(quaternion) * 180 / Math.PI * FPS)
      before = quaternion.clone()

      if (plane.material.opacity < 0.5) continue      // landing: it fades
      camera.position.copy(position); camera.quaternion.copy(quaternion)
      camera.fov = fov; camera.aspect = width / height
      camera.setViewOffset(width, height, 0, -(centreY - 0.5) * height, width, height)
      camera.updateMatrixWorld()
      const at = plane.position.clone().project(camera), x = (at.x + 1) / 2 * width, y = (1 - at.y) / 2 * height
      const isBehindPanel = y < panelBottom && Math.abs(x - width / 2) < 220
      if (isBehindPanel || y < 0 || y > height || x < 0 || x > width) hidden.push((i / FPS).toFixed(1))
    }

    const fastest = Math.max(...turning)
    const jolt = Math.max(...turning.slice(1).map((speed, i) => Math.abs(speed - turning[i])))
    if (FPS === 60) check(`${name}: a smooth camera, ${fastest.toFixed(0)}° a second at most`, () => {
      assert.ok(fastest < 60, `${fastest.toFixed(0)}° a second, ${(turning.indexOf(fastest) / FPS).toFixed(1)} s in`)
      assert.ok(jolt < 1, `changes by ${jolt.toFixed(2)}° a second between two frames`)
    })
    if (FPS === 60) check(`${name}: the sun moves smoothly, also to the next flight`, () => {
      const jump = Math.max(...sunMoves.slice(1).map((move, i) => Math.abs(move - sunMoves[i])))
      assert.ok(jump < 0.03, `a jump of ${jump.toFixed(2)}°`)
    })
    check(`${name} on ${where}: the plane in sight`, () => assert.deepEqual([...new Set(hidden)], []))
  }
})

check('the moon line waits for the landing, then is drawn from departure to arrival', () => {
  const opening = createOpeningFlight({ draw: () => 0 }), { script } = layOut(FLIGHTS[0])
  opening.begin()
  const [moonLine] = opening.group.children.flatMap(child => child.children).filter(child => child.name === 'moon-path')
  const drawn = () => moonLine.children.filter(part => part.visible).reduce((sum, { geometry }) => sum + Math.min(geometry.drawRange.count, geometry.index?.count ?? geometry.attributes.position.count), 0)
  const seen = []
  for (let ms = 0; ms < script.turn[0] / 0.9 * 1000; ms += 40) {
    opening.update(40, false, SCREENS['a laptop'])
    seen.push({ seconds: ms / 1000 * 0.9, drawn: drawn() })
  }
  assert.ok(seen.filter(({ seconds }) => seconds < script.flying[1]).every(({ drawn }) => drawn === 0))
  const after = seen.filter(({ seconds }) => seconds > script.tell[0]).map(({ drawn }) => drawn)
  assert.ok(after.every((count, i) => i === 0 || count >= after[i - 1]) && after.at(-1) > 100)
})

check('sunset and sunrise come when the app says they do', () => {
  // What /flight/LHR-HND/2027-01-15/1100Z shows
  const { leaves, changes } = layOut(FLIGHTS.find(({ to }) => to.city === 'Tokyo'))
  assert.equal(new Date(leaves).toISOString(), '2027-01-15T11:00:00.000Z')
  assert.deepEqual(changes.map(({ type, time }) => `${type} ${time}`), ['sunset 2h 48m', 'sunrise 10h 45m'])
})

check('the moon is where suncalc says it is', () => {
  const moon = new THREE.Vector3()
  for (let day = 0; day < 365; day += 7.3) {
    const ms = Date.UTC(2027, 0, 1) + day * 86_400_000, { x, y, z } = moonAt(ms, moon)
    const latitude = Math.asin(y) * 180 / Math.PI, longitude = Math.atan2(-z, x) * 180 / Math.PI
    assert.ok(latLonToVector3(latitude, longitude, 1).distanceTo(moon) < 1e-9)
    assert.ok(SunCalc.getMoonPosition(new Date(ms), latitude, longitude).altitude > 89.99 * Math.PI / 180, 'not overhead')
  }
})

check('every flight comes round, and none twice in a row', () => {
  const draw = createDeck(FLIGHTS.length)
  const drawn = Array.from({ length: FLIGHTS.length * 200 }, draw)
  for (let i = 0; i < drawn.length; i += FLIGHTS.length) assert.equal(new Set(drawn.slice(i, i + FLIGHTS.length)).size, FLIGHTS.length)
  assert.ok(drawn.every((flight, i) => flight !== drawn[i - 1]))
})

console.log('\nAll opening flight checks passed')
