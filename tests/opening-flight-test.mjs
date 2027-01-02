// Checks the flights that play when the site opens (src/utils/openingFlight.js): that each has
// something to show, that the camera and the sun move without jolts, also from one flight to the
// next, that the plane stays in sight, and that the whole route is, once it has landed. Also that the
// camera goes smoothly from there to what the visitor searches, or to the same flight with a click on its name.
// Run with: node tests/opening-flight-test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'

// Labels are drawn on a canvas, which Node doesn't have; they play no part here
globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class {}
console.warn = () => {}

const THREE = await import('three')
const { FLIGHTS, createDeck, createOpeningFlight, prepare } = await import('../src/utils/openingFlight.js')
const { PACE, layOut } = await import('../src/utils/flightScene.js')
const { LABEL } = await import('../src/utils/sceneUtils.js')

const { latLonToVector3 } = await import('../src/utils/geoUtils.js')
const { createGlobeCamera, viewOfCity, viewOfRoute } = await import('../src/utils/globeCamera.js')
const { moonAt } = await import('../src/utils/moon.js')
const { SUNSET_ANGLE } = await import('../src/utils/solarUtils.js')
const { default: SunCalc } = await import('suncalc')
const { createSkyClock } = await import('../src/utils/skyClock.js')

const check = (name, test) => { test(); console.log(`  ok    ${name}`) }

/** The opening in an app: with the camera that the visitor turns. */
function open(options, { width, height } = { width: 1440, height: 820 }) {
  const camera = new THREE.PerspectiveCamera(75, width / height, 0.01, 1000)
  camera.position.copy(latLonToVector3(45, 9, 3.5))
  camera.lookAt(0, 0, 0)
  const globeCamera = createGlobeCamera(camera, {}, () => {})
  return { camera, globeCamera, opening: createOpeningFlight({ camera, globeCamera, home: 3.5, ...options }) }
}

const SCREENS = {
  'a laptop': { width: 1440, height: 820, top: 290 },
  'a large screen': { width: 1920, height: 1080, top: 290 },
  'a low window': { width: 1100, height: 600, top: 290 },
  'a phone': { width: 390, height: 664, top: 300 },
  'a tall phone': { width: 393, height: 760, top: 300 },
  'a small phone': { width: 375, height: 553, top: 300 },
}

FLIGHTS.forEach((flight, index) => {
  const name = `${flight.from.city} to ${flight.to.city}`
  const { script, route } = prepare(flight), { changes } = route
  check(`${name} has a sunset and a sunrise`, () => {
    const types = changes.map(change => change.type)
    assert.ok(types.includes('sunset') && types.includes('sunrise'), types.join(', '))
  })

  for (const [where, screen] of Object.entries(SCREENS)) {
    // This flight, then the turn to the next one
    const FPS = ['a laptop', 'a phone'].includes(where) ? 60 : 20      // turning is the same on all wide screens, and on all upright ones
    const order = [index, (index + 1) % FLIGHTS.length]
    const { opening } = open({ draw: () => order.shift() }, screen)
    opening.begin(true)
    const plane = opening.group.children.find(child => child.geometry?.type === 'PlaneGeometry')
    const camera = new THREE.PerspectiveCamera()
    const { width, height, top } = screen
    const turning = [], hidden = []      // the globe also turns to the next flight at the end, faster but from afar
    const covered = new Set()      // airports behind the search panel meanwhile, on a wide screen
    const ends = []        // the two airports with their labels, once the camera is back from the plane
    let before = null
    const clock = createSkyClock(), sunMoves = []      // degrees between two frames
    let sunBefore = null

    let seconds = 0
    for (let i = 0; i < (script.length + 1) / 0.85 * FPS; i++) {
      if (FPS === 60) {
        const { latitude, longitude } = clock.at(opening.departure, opening.time, opening.departure, 1000 / FPS, opening.turnMs)
        const sun = latLonToVector3(latitude, longitude, 1)
        if (sunBefore) sunMoves.push(sunBefore.angleTo(sun) * 180 / Math.PI)
        sunBefore = sun
      }
      opening.update(1000 / FPS, false, screen)
      seconds += 1 / FPS * PACE
      const { position, quaternion, fov, centreY } = opening.pose
      if (before) turning.push(before.angleTo(quaternion) * 180 / Math.PI * FPS)
      before = quaternion.clone()

      const isTold = seconds > script.pullOut[1] && seconds < script.turn[0]
      if (!isTold && plane.material.opacity < 0.5) continue      // landing: it fades
      camera.position.copy(position); camera.quaternion.copy(quaternion)
      camera.fov = fov; camera.aspect = width / height
      camera.setViewOffset(width, height, 0, -(centreY - 0.5) * height, width, height)
      camera.updateMatrixWorld()
      if (isTold) {
        if (width > height) {
          for (const u of [0, 1]) {
            const { x, y } = route.pointAt(u, new THREE.Vector3()).multiplyScalar(2.01).project(camera)
            if ((1 - y) / 2 * height < top && Math.abs(x) * width / 2 < 220) covered.add(u ? flight.to.city : flight.from.city)
          }
          continue
        }
        const [from, afterIt, beforeIt, to] = [0, 1 / 16, 15 / 16, 1].map(u => {
          const place = route.pointAt(u, new THREE.Vector3()).multiplyScalar(2.01)
          assert.ok(place.dot(position) > 4.04, 'behind the globe')
          place.project(camera)
          return { x: (place.x + 1) / 2 * width, y: (1 - place.y) / 2 * height }
        })
        for (const [end, next] of [[from, afterIt], [to, beforeIt]]) {
          const x = end.x - next.x, y = end.y - next.y, away = Math.hypot(x, y)
          const middle = { x: end.x + x / away * (LABEL.width / 2 + LABEL.gap), y: end.y + y / away * (LABEL.height / 2 + LABEL.gap) }
          ends.push({ lean: Math.atan2(Math.abs(from.y - to.y), Math.abs(from.x - to.x)), left: middle.x - LABEL.width / 2, right: middle.x + LABEL.width / 2, top: middle.y - LABEL.height / 2, bottom: middle.y + LABEL.height / 2 })
        }
        continue
      }
      const at = plane.position.clone().project(camera), x = (at.x + 1) / 2 * width, y = (1 - at.y) / 2 * height
      const isBehindPanel = y < top && Math.abs(x - width / 2) < 220
      if (isBehindPanel || y < 0 || y > height || x < 0 || x > width) hidden.push((i / FPS).toFixed(1))
    }

    const fastest = Math.max(...turning)
    const jolt = Math.max(...turning.slice(1).map((speed, i) => Math.abs(speed - turning[i])))
    if (FPS === 60) check(`${name} on ${where}: a smooth camera, ${fastest.toFixed(0)}° a second at most`, () => {
      assert.ok(fastest < 60, `${fastest.toFixed(0)}° a second, ${(turning.indexOf(fastest) / FPS).toFixed(1)} s in`)
      assert.ok(jolt < 1, `changes by ${jolt.toFixed(2)}° a second between two frames`)
    })
    if (where === 'a laptop') check(`${name}: the sun moves smoothly, also to the next flight`, () => {
      const jump = Math.max(...sunMoves.slice(1).map((move, i) => Math.abs(move - sunMoves[i])))
      assert.ok(jump < 0.03, `a jump of ${jump.toFixed(2)}°`)
    })
    check(`${name} on ${where}: the plane in sight`, () => assert.deepEqual([...new Set(hidden)], []))
    if (width > height && height > 700) check(`${name} on ${where}: after the landing the search panel covers neither airport`, () => assert.deepEqual([...covered], []))
    if (height > width) check(`${name} on ${where}: after the landing the whole route leans between the panel and the flight's name`, () => {
      assert.ok(ends.length > 50)
      const room = { left: Math.min(...ends.map(end => end.left)), right: Math.max(...ends.map(end => end.right)), top: Math.min(...ends.map(end => end.top)), bottom: Math.max(...ends.map(end => end.bottom)) }
      assert.ok(room.left > 0 && room.right < width && room.top > top + 6 && room.bottom < height - 82, `labels from ${room.left.toFixed(0)} to ${room.right.toFixed(0)} and from ${room.top.toFixed(0)} to ${room.bottom.toFixed(0)}`)
      const lean = Math.min(...ends.map(end => end.lean)) * 180 / Math.PI
      assert.ok(lean > 18, `leans by ${lean.toFixed(0)}°`)
    })
  }
})

check('the moon line waits for the landing, then is drawn from departure to arrival', () => {
  const { opening } = open({ draw: () => 0 }), { script } = prepare(FLIGHTS[0])
  opening.begin(true)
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

// The visitor picks a city, at any time and anywhere, or clicks on the logo later
{
  const CITIES = { Milan: [45.46, 9.19], Tokyo: [35.68, 139.69], Auckland: [-36.85, 174.76], Santiago: [-33.45, -70.67], Reykjavik: [64.15, -21.94], 'Cape Town': [-33.92, 18.42] }
  const screen = SCREENS['a laptop'], FPS = 60
  const MOMENTS = { 'before the take-off': () => 2, 'on the way down': () => 6, 'beside the plane': ({ flying }) => (flying[0] + flying[1]) / 2, 'on the way out': ({ pullOut }) => pullOut[0] + 4, 'after the landing': ({ still }) => still }
  let worst = { fastest: 0 }
  const follow = (camera, opening, frames, turnGlobe, screen = SCREENS['a laptop']) => {
    const moves = [], view = new THREE.PerspectiveCamera(), towards = new THREE.Vector3(), ahead = new THREE.Vector3()
    for (let i = 0; i < frames; i++) {
      turnGlobe(1000 / FPS)
      opening.update(1000 / FPS, false, screen)
      const { position, quaternion, fov } = opening.isOver ? camera : opening.pose
      view.position.copy(position); view.quaternion.copy(quaternion)
      const away = view.position.length()
      moves.push({
        quaternion: quaternion.clone(),
        size: 2 / Math.sqrt(away * away - 4) / Math.tan(fov / 2 * Math.PI / 180),       // of the globe, in half heights of the screen
        // How far the middle of the picture is from the globe, in degrees
        past: (towards.copy(position).negate().angleTo(ahead.set(0, 0, -1).applyQuaternion(quaternion)) - Math.asin(2 / away)) * 180 / Math.PI,
      })
    }
    return moves
  }
  const isGood = (moves, name) => {
    const turning = moves.slice(1).map(({ quaternion }, i) => quaternion.angleTo(moves[i].quaternion) * 180 / Math.PI * FPS)
    const fastest = Math.max(...turning), jolt = Math.max(...turning.slice(1).map((speed, i) => Math.abs(speed - turning[i])))
    if (fastest > worst.fastest) worst = { fastest, name }
    assert.ok(fastest < 110, `${name}: ${fastest.toFixed(0)}° a second`)
    assert.ok(jolt < 6, `${name}: changes by ${jolt.toFixed(1)}° a second between two frames, at ${(turning.slice(1).map((speed, i) => Math.abs(speed - turning[i])).indexOf(jolt) / FPS).toFixed(2)} s`)
    const past = Math.max(...moves.map(move => move.past))
    assert.ok(past < 0, `${name}: looks past the globe by ${past.toFixed(0)}°`)
    const sizes = moves.map(({ size }) => size), [first, last] = [sizes[0], sizes.at(-1)]
    assert.ok(Math.min(...sizes) > Math.min(first, last) * 0.98 && Math.max(...sizes) < Math.max(first, last) * 1.25,      // on its way down to the plane it can't turn back at once
       `${name}: the globe grows and shrinks, ${sizes[0].toFixed(2)} to ${last.toFixed(2)} by ${Math.min(...sizes).toFixed(2)} and ${Math.max(...sizes).toFixed(2)}`)
  }
  for (const [moment, when] of Object.entries(MOMENTS)) {
    check(`from the opening to a city, ${moment}`, () => {
      for (const index of [0, 3, 6]) {
        for (const [city, [lat, lon]] of Object.entries(CITIES)) {
          const { camera, globeCamera, opening } = open({ draw: () => index })
          opening.begin(true)
          for (let i = 0; i < when(prepare(FLIGHTS[index]).script) / 0.9 * FPS; i++) opening.update(1000 / FPS, false, screen)
          const still = follow(camera, opening, 2, () => {})
          opening.end(viewOfCity({ lat, lon }, 3.5))
          isGood([...still, ...follow(camera, opening, 8 * FPS, ms => globeCamera.update(ms))], `${FLIGHTS[index].to.city} flight to ${city}`)
          assert.ok(opening.isOver && camera.position.angleTo(latLonToVector3(lat - 10, lon, 1)) < 0.001, 'not above the city')
        }
      }
    })
  }
  console.log(`        ${worst.fastest.toFixed(0)}° a second at most: ${worst.name}`)

  // The visitor clicks on the flight's name, which searches it: the globe shows its estimated route
  for (const [moment, when] of Object.entries(MOMENTS)) {
    check(`from the opening to the same flight in the search panel, ${moment}`, () => {
      for (const where of ['a laptop', 'a phone']) {
        const screen = SCREENS[where]
        FLIGHTS.forEach((flight, index) => {
          if (index % 3) return
          const { camera, globeCamera, opening } = open({ draw: () => index }, screen)
          opening.begin(true, screen)
          for (let i = 0; i < when(prepare(flight).script) / 0.9 * FPS; i++) opening.update(1000 / FPS, false, screen)
          assert.equal(opening.plan, flight)
          const still = follow(camera, opening, 2, () => {}, screen), view = viewOfRoute(layOut(opening.plan), screen)
          opening.end(view)
          globeCamera.goTo(view)      // the search asks for it too: it is on its way already
          isGood([...still, ...follow(camera, opening, 8 * FPS, ms => globeCamera.update(ms), screen)], `${flight.from.city} to ${flight.to.city} on ${where}`)
          assert.ok(opening.isOver && camera.quaternion.angleTo(view.quaternion) < 0.001, 'not above the route')
        })
      }
    })
  }
  check('back to the opening, from any place', () => {
    for (const [city, [lat, lon]] of Object.entries(CITIES)) {
      const { camera, globeCamera, opening } = open({ draw: () => 0 })
      camera.position.copy(latLonToVector3(lat, lon, 3.5)); camera.lookAt(0, 0, 0)
      const still = [{ quaternion: camera.quaternion.clone(), size: 2 / Math.sqrt(3.5 ** 2 - 4) / Math.tan(37.5 * Math.PI / 180), past: -20 }]
      opening.begin()
      isGood([...still, ...follow(camera, opening, 7 * FPS, ms => globeCamera.update(ms)).filter((_, i) => i < 5 * FPS)], `from ${city}`)
    }
  })
}

check('sunset and sunrise come when the app says they do', () => {
  // What /flight/LHR-HND/2027-01-15/1100Z shows
  const { leaves, changes } = prepare(FLIGHTS.find(({ to }) => to.city === 'Tokyo')).route
  assert.equal(new Date(leaves).toISOString(), '2027-01-15T11:00:00.000Z')
  assert.deepEqual(changes.map(({ type, time }) => `${type} ${time}`), ['sunset 2h 40m', 'sunrise 10h 55m'])
})

check('the daylight is what lies between the sunrises and the sunsets, to the minute', () => {
  for (const flight of FLIGHTS) {
    const { changes, daylight, lasts, sunAngleAt } = prepare(flight).route
    const minutes = changes.map(({ time }) => { const [hours, rest] = time.match(/\d+/g).map(Number); return hours * 60 + rest })
    const marks = [0, ...minutes, Math.round(lasts / 60_000)], first = changes[0].type === 'sunset' ? 0 : 1      // which stretches are by day
    const sum = marks.slice(1).reduce((total, mark, i) => total + (i % 2 === first ? mark - marks[i] : 0), 0)
    assert.equal(daylight, sum, `${flight.from.city} to ${flight.to.city}`)
    for (const { u } of changes) assert.ok(Math.abs(sunAngleAt(u) - SUNSET_ANGLE) < 0.01)
  }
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

check('the search panel knows the airports, in the same places', () => {
  const airports = new Map(JSON.parse(fs.readFileSync(new URL('../public/airports.json', import.meta.url))).map(airport => [airport.iata, airport]))
  for (const { city, code, lat, lon } of FLIGHTS.flatMap(({ from, to }) => [from, to])) {
    const airport = airports.get(code)
    assert.ok(airport?.municipality.startsWith(city), `${code} is in ${airport?.municipality}`)      // Frankfurt am Main
    assert.ok(Math.abs(airport.lat - lat) < 0.02 && Math.abs(airport.lon - lon) < 0.02, `${code} is somewhere else`)
  }
})

check('every flight comes round, and none twice in a row', () => {
  const draw = createDeck(FLIGHTS.length)
  const drawn = Array.from({ length: FLIGHTS.length * 200 }, draw)
  for (let i = 0; i < drawn.length; i += FLIGHTS.length) assert.equal(new Set(drawn.slice(i, i + FLIGHTS.length)).size, FLIGHTS.length)
  assert.ok(drawn.every((flight, i) => flight !== drawn[i - 1]))
})

console.log('\nAll opening flight checks passed')
