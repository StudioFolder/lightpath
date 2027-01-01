/**
 * Pointing at the major airports: which one is found, also where several are close together. Run with:
 *   node tests/major-airports-test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as THREE from 'three'

const context = new Proxy({}, { get: (_, name) => name === 'measureText' ? () => ({ width: 200 }) : () => {}, set: () => true })
globalThis.document = { createElement: () => ({ getContext: () => context }) }
globalThis.Image = class { set src(_) { this.onload() } }
const { createMajorAirports } = await import('../src/utils/majorAirports.js')
const { latLonToVector3 } = await import('../src/utils/geoUtils.js')

const read = (file) => JSON.parse(fs.readFileSync(new URL(`../public/${file}`, import.meta.url)))
const all = new Map(read('airports.json').map(({ iata, municipality, lat, lon }) => [iata, { code: iata, city: municipality, lat, lon }]))
const airports = read('major-airports.json').map(code => all.get(code))
const check = async (name, test) => { await test(); console.log(`  ok    ${name}`) }

// A laptop's screen, and the camera where it usually is
const SCREEN = { width: 1440, height: 800, top: 0 }
const camera = new THREE.PerspectiveCamera(75, SCREEN.width / SCREEN.height, 0.01, 1000)
const lookAt = (lat, lon) => {
  camera.position.copy(latLonToVector3(lat, lon, 3.5))
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
}
const onScreen = (code) => {
  const { lat, lon } = all.get(code), at = latLonToVector3(lat, lon, 2.005).project(camera)
  return { x: (at.x + 1) / 2 * SCREEN.width, y: (1 - at.y) / 2 * SCREEN.height }
}
const start = () => {
  const majors = createMajorAirports(airports, { isPhone: false })
  majors.setSearch({ chosen: null, next: 'departure' })
  const draw = () => majors.group.children[0].onBeforeRender({ getPixelRatio: () => 1 }, null, camera)
  const update = () => { draw(); majors.update(100, SCREEN, null) }
  const pointAt = (place) => { majors.point(place); update(); return majors.pointed }
  const labels = async () => { update(); await new Promise(resolve => setTimeout(resolve, 5)); update(); update(); return majors.group.children.filter(({ userData, visible }) => userData.isLabel && visible) }
  return { majors, update, pointAt, labels }
}

await check('each one can be pointed at, also where several are close together', () => {
  const { pointAt } = start()
  assert.deepEqual(airports.filter(({ code, lat, lon }) => {
    lookAt(lat - 15 * Math.sign(lat), lon)
    return pointAt(onScreen(code)) !== code
  }).map(({ code }) => code), [])
})

await check('between two that are close, it is the busier one', () => {
  const { pointAt } = start()
  lookAt(45, 0)
  const a = onScreen('LHR'), b = onScreen('LGW')
  assert.equal(pointAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), 'LHR')
})

await check('none far from all, nor behind the globe, nor when the layer is off', () => {
  const { majors, pointAt } = start()
  lookAt(45, 9)
  assert.equal(pointAt({ x: 20, y: 20 }), null)
  const mxp = onScreen('MXP')
  lookAt(-45, -171)
  assert.notEqual(pointAt(mxp), 'MXP')
  lookAt(45, 9)
  majors.setShown(false)
  assert.equal(pointAt(mxp), null)
})

await check('under a mouse that lies still no other comes up, and the one that is there goes', () => {
  const { majors, update, pointAt } = start()
  lookAt(45, 9)
  assert.equal(pointAt(onScreen('MXP')), 'MXP')
  for (let lon = 9; lon < 60; lon += 0.5) { lookAt(45, lon); update(); assert.ok([null, 'MXP'].includes(majors.pointed)) }
  assert.equal(majors.pointed, null)
})

await check('it has one label, which goes when the mouse does', async () => {
  const { majors, pointAt, labels } = start()
  lookAt(45, 9)
  pointAt(onScreen('MXP'))
  assert.equal((await labels()).length, 1)
  majors.point(null)
  assert.equal((await labels()).length, 0)
  assert.equal(majors.group.children.length, 1)
})

await check('a tap shows the name, a second one chooses, on the dot or on the label', async () => {
  const { majors, update, labels } = start()
  lookAt(30, 9)
  const malta = onScreen('MLA')
  for (const second of [malta, { x: malta.x + 20, y: malta.y - 19 }]) {
    update()
    assert.equal(majors.tap({ x: malta.x + 6, y: malta.y + 5 }), null)
    assert.equal((await labels()).length, 1)
    assert.equal(majors.tap(second), 'MLA')
    assert.equal((await labels()).length, 0)
  }
})

await check('the airport that is in already keeps its label, and can’t be chosen again', async () => {
  const { majors, pointAt, labels } = start()
  lookAt(45, 9)
  majors.setSearch({ chosen: all.get('MXP'), next: 'arrival' })
  pointAt(onScreen('MXP'))
  assert.equal(majors.canChoose, false)
  assert.equal((await labels()).length, 1)
  pointAt(onScreen('FCO'))
  assert.equal(majors.canChoose, true)
  assert.equal((await labels()).length, 2)
})

console.log('\nAll major airport checks passed')
