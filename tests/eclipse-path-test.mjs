// Checks an eclipse along a flight (src/utils/eclipseAlong.js), and that the path and its tip tell the same.
// Run with: node tests/eclipse-path-test.mjs
import assert from 'node:assert/strict'

// Labels are drawn on a canvas, which Node doesn't have; they play no part here
globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({}), set: () => true }) }) }
globalThis.Image = class {}
console.warn = () => {}

const { createFlight, layOut, latLonOf } = await import('../src/utils/flightScene.js')
const { seeEclipseAlong } = await import('../src/utils/eclipseAlong.js')
const { readPath } = await import('../src/utils/pathReading.js')
const { default: SunCalc } = await import('suncalc')

let failures = 0
const check = (name, test) => {
  try { test(); console.log(`  ok    ${name}`) } catch (error) { failures++; console.error(`  FAIL  ${name}: ${error.message}`) }
}
const AT = { CMN: [33.3675, -7.59], TUN: [36.851, 10.2272], MAD: [40.4719, -3.5626], LIS: [38.7813, -9.1359], JED: [21.6796, 39.1565], LHR: [51.47, -0.46], JFK: [40.64, -73.78], EZE: [-34.82, -58.54], GRU: [-23.43, -46.47] }
const place = (code) => ({ lat: AT[code][0], lon: AT[code][1], code })
const fly = (from, to, departure) => { const route = layOut({ from: place(from), to: place(to), departure }); return { route, eclipse: seeEclipseAlong(route) } }

const along = fly('CMN', 'TUN', '2027-08-02T07:45Z'), across = fly('MAD', 'CMN', '2027-08-02T07:50Z'), near = fly('LIS', 'TUN', '2027-08-02T07:45Z')

check('flights that go through the shadow see totality, one that passes beside it does not', () => {
  for (const { eclipse } of [along, across]) {
    assert.equal(eclipse.kind, 'total')
    const [from, to] = eclipse.central.minutes
    assert.ok(to - from > 2 && to - from < 9, `${to - from} minutes`)
  }
  assert.equal(near.eclipse.kind, 'partial')
  assert.ok(near.eclipse.most.covered > 0.9 && near.eclipse.most.covered < 1)
  assert.equal(near.eclipse.central, null)
})

check('nothing on other days, nor far away on the day itself', () => {
  assert.equal(fly('CMN', 'TUN', '2027-08-03T07:45Z').eclipse, null)
  assert.equal(fly('LHR', 'JFK', '2027-01-15T11:00Z').eclipse, null)
  assert.equal(fly('EZE', 'GRU', '2027-08-02T09:00Z').eclipse, null)
})

check('totality is where the path says it is, to the edge', () => {
  for (const { eclipse } of [along, across]) {
    const [from, to] = eclipse.central.u
    for (const [u, isTotal] of [[from - 0.001, false], [from + 0.001, true], [to - 0.001, true], [to + 0.001, false]]) assert.equal(eclipse.sunAt(u).isTotal, isTotal, `at ${u}`)
  }
})

check('the moon covers as much of the sun as is said, and comes from above on a morning in Africa', () => {
  const { eclipse } = along
  for (let u = 0.05; u < 1; u += 0.05) {
    const { covered, moon: { x, y, size } } = eclipse.sunAt(u)
    let inside = 0, all = 0
    for (let i = -1; i <= 1; i += 0.01) for (let j = -1; j <= 1; j += 0.01) if (i * i + j * j <= 1) { all++; if (Math.hypot(i - x, j - y) <= size) inside++ }
    assert.ok(Math.abs(inside / all - covered) < 0.005, `${inside / all} instead of ${covered}`)
  }
  assert.ok(eclipse.sunAt(0.2).moon.y > 0 && eclipse.sunAt(0.9).moon.y < 0)
})

check('the tip has the sun of that place, darker colours, and nothing once it is over', () => {
  const { route, eclipse } = along, middle = eclipse.most.u
  const reading = readPath(route, middle, { eclipse }), before = readPath(route, middle)
  assert.ok(reading.eclipse.isTotal && reading.eclipse.lasts > 2)
  assert.equal(before.eclipse, null)
  const red = (css) => Number(css.match(/\d+/)[0])
  assert.ok(red(reading.light.colours[2]) < red(before.light.colours[2]) * 0.2)
  const long = fly('CMN', 'JED', '2027-08-02T07:30Z')
  assert.equal(readPath(long.route, 0.9, { eclipse: long.eclipse }).eclipse, null)
})

check('the sun is where suncalc says it is', () => {
  const { route, eclipse } = across, { lat, lon } = latLonOf(route.pointAt(eclipse.most.u, route.centre.clone()))
  const { altitude } = SunCalc.getPosition(new Date(route.leaves + eclipse.most.minutes * 60_000), lat, lon)
  assert.ok(Math.abs(90 - route.sunAngleAt(eclipse.most.u) - altitude * 180 / Math.PI) < 0.3)
})

check('only a flight in an eclipse has a line that knows of it', () => {
  const lineOf = (eclipse, route) => createFlight(route, { isPaper: false, scale: 1, eclipse }).group.children[0]
  const dark = lineOf(along.eclipse, along.route), usual = lineOf(null, along.route)
  assert.ok('ECLIPSE' in dark.material.defines && dark.geometry.attributes.covered)
  assert.ok(!('ECLIPSE' in usual.material.defines) && !usual.geometry.attributes.covered)
  assert.deepEqual(dark.material.uniforms.uTotal.value.toArray(), along.eclipse.central.u)
})

const started = performance.now()
for (let i = 0; i < 20; i++) seeEclipseAlong(along.route)
const each = (performance.now() - started) / 20
check('it takes no time that could be noticed', () => assert.ok(each < 40, `${each.toFixed(1)} ms`))

if (failures) { console.error(`\n${failures} failed`); process.exit(1) }
console.log(`\nAll eclipse path checks passed (${each.toFixed(1)} ms for a flight)`)
