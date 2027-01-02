// Checks the flights that are searched (src/utils/searchedFlight.js): that the camera moves without
// jolts from take-off to landing, also when the visitor turns the globe, moves the slider, plays the
// flight again or changes the date, and that the plane stays in sight.
// Run with: node tests/searched-flight-test.mjs
import assert from 'node:assert/strict'

// Labels are drawn on a canvas, which Node doesn't have; they play no part here
globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class {}
console.warn = () => {}

const THREE = await import('three')
const { createSearchedFlight } = await import('../src/utils/searchedFlight.js')
const { createGlobeCamera, viewOfRoute, viewFrom, USUAL_FOV } = await import('../src/utils/globeCamera.js')
const { layOut, placesAlong } = await import('../src/utils/flightScene.js')
const { createFlownPath } = await import('../src/utils/routeInterpolation.js')
const { computeMoonSummary } = await import('../src/utils/solarUtils.js')
const { createSkyClock } = await import('../src/utils/skyClock.js')
const { latLonToVector3, sizeOnScreen, getFlightScale, halfOnScreen } = await import('../src/utils/geoUtils.js')

let failures = 0
const check = (name, test) => {
  try { test(); console.log(`  ok    ${name}`) } catch (error) { failures++; console.error(`  FAIL  ${name}: ${error.message}`) }
}

const AT = { LHR: [51.47, -0.46], CDG: [49.01, 2.55], HND: [35.55, 139.78], JFK: [40.64, -73.78], MXP: [45.63, 8.73], FCO: [41.8, 12.24], LIN: [45.45, 9.28], SYD: [-33.95, 151.18], EZE: [-34.82, -58.54], AMS: [52.31, 4.76], SCL: [-33.39, -70.79], SIN: [1.35, 103.99], ZRH: [47.46, 8.55], CPT: [-33.96, 18.6], HEL: [60.32, 24.96] }
const place = (code) => ({ lat: AT[code][0], lon: AT[code][1], code })
const estimated = (from, to, departure = '2027-01-15T11:00Z') => layOut({ from: place(from), to: place(to), departure })

/** An invented track: a turn after take-off, a detour, and a wide turn before landing, slower near the ground. */
function flown(from, to, hours, departure = '2027-01-15T11:00Z') {
  const straight = estimated(from, to), leaves = Date.parse(departure), points = [{ ...place(from), timestamp: departure }]
  const count = Math.max(15, Math.round(hours * 8)), at = new THREE.Vector3(), heading = new THREE.Vector3(), side = new THREE.Vector3()
  const turn = 25 / straight.km
  for (let i = 1; i < count; i++) {
    const t = i / count, u = t - 0.03 * Math.sin(2 * Math.PI * t)
    straight.pointAt(u, at); straight.headingAt(u, heading); side.crossVectors(heading, at)
    const aside = 0.03 * Math.sin(3 * Math.PI * t) * Math.min(1, straight.km / 6000) + (i === 1 ? turn * straight.km / 6371 * 1.6 : i === count - 1 ? -turn * straight.km / 6371 * 1.8 : 0)
    at.addScaledVector(side, aside).normalize()
    points.push({ lat: Math.asin(at.y) * 180 / Math.PI, lon: Math.atan2(at.z, -at.x) * 180 / Math.PI - 180, timestamp: new Date(leaves + t * hours * 3_600_000).toISOString() })
  }
  points.push({ ...place(to), timestamp: new Date(leaves + hours * 3_600_000).toISOString() })
  return layOut({ from: place(from), to: place(to), departure, lasts: hours * 3_600_000, path: createFlownPath(points, 1) })
}

/** Tokyo to Helsinki over the Bering Strait and the pole, as AY62 flew it on 30 December 2026: far from the shortest line, over Siberia. */
function overThePole(departure = '2027-01-15T11:00Z') {
  const track = [[0, AT.HND], [1.6, [44.64, 151.48]], [3.1, [54.54, 164.66]], [5, [64.44, -169.76]], [6.4, [75.67, -167.31]], [7.8, [87, -179.12]], [8.6, [86.3, 27.69]], [10, [74.97, 23.55]], [11.1, [66.83, 24.99]], [12.08, AT.HEL]]
  const points = track.map(([hours, [lat, lon]]) => ({ lat, lon, timestamp: new Date(Date.parse(departure) + hours * 3_600_000).toISOString() }))
  return layOut({ from: place('HND'), to: place('HEL'), departure, lasts: 12.08 * 3_600_000, path: createFlownPath(points, 1) })
}

check('only estimated routes go by the average winds, real flights keep the time they took', () => {
  const calm = estimated('JFK', 'LHR', '2027-07-15T11:00Z'), windy = estimated('JFK', 'LHR', '2027-01-15T11:00Z')
  assert.ok(windy.lasts < calm.lasts)
  for (const departure of ['2027-07-15T11:00Z', '2027-01-15T11:00Z']) assert.equal(flown('JFK', 'LHR', 6.4, departure).lasts, 6.4 * 3_600_000)
})

check('shorter flights are slower and seen from closer, with no steps, and long ones all alike', () => {
  const along = (km) => { const { script } = layOut({ from: { lat: 0, lon: 0 }, to: { lat: 0, lon: km / 6371 * 180 / Math.PI }, departure: '2027-01-15T11:00Z' }); return { km, air: script.flying[1] - script.flying[0], height: getFlightScale(km).cameraRadius - 2 } }
  const all = Array.from({ length: 99 }, (_, i) => along(100 + i * 50))
  all.slice(1).forEach(({ km, air, height }, i) => {
    const before = all[i]
    assert.ok(air > before.air && air - before.air < 0.7, `${km} km takes ${(air - before.air).toFixed(2)} s more than ${before.km} km`)
    assert.ok(height >= before.height && height / before.height < 1.25, `${km} km is seen from ${(height / before.height).toFixed(2)} times as high as ${before.km} km`)
  })
  for (const km of [4001, 5540, 9600, 15000]) {
    const { air, height } = along(km)
    assert.ok(Math.abs(air - km / 300 - 5) < 1e-6 && height === 1.5, `${km} km isn't as it was`)
  }
  assert.ok(along(475).air > 11 && along(475).height < 0.4)
})

const LAPTOP = { width: 1440, height: 820, top: 78, bottom: 600 }
const LOW = { width: 1100, height: 600, top: 78, bottom: 380 }
const PHONE = { width: 390, height: 664, top: 66, bottom: 490 }

/** The app around a flight: its camera, its clock, and a visitor. */
function createApp(screen) {
  const camera = new THREE.PerspectiveCamera(75, screen.width / screen.height, 0.01, 1000)
  camera.position.copy(latLonToVector3(45, 9, 3.5))
  camera.lookAt(0, 0, 0)
  const globeCamera = createGlobeCamera(camera, {}, () => {})
  const searched = createSearchedFlight({ camera, globeCamera })
  const plane = searched.group.children.find(child => child.geometry?.type === 'PlaneGeometry')
  const sky = createSkyClock(), view = new THREE.PerspectiveCamera()
  const FPS = 60
  const app = {
    camera, globeCamera, searched, plane,
    progress: 0, isPlaying: false, isFollowing: true, isTurning: false, isScrubbing: false,
    moves: [], hidden: [], suns: [],
    begin(route) {
      searched.begin(route, { moon: computeMoonSummary(placesAlong(route, 400), route.leaves, route.lasts)?.perPoint, viewportScale: 1, view: viewOfRoute(route, screen), isFollowing: true })
      Object.assign(app, { progress: 0, isPlaying: true, isFollowing: true })
    },
    step(turnBy = 0) {
      if (turnBy) { camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), turnBy); camera.lookAt(0, 0, 0) }
      globeCamera.update(1000 / FPS)
      app.progress = searched.update(1000 / FPS, { ...app, screen, layers: { moon: 1, aurora: 1, plane: 1 } })
      if (app.progress >= 1) app.isPlaying = false

      // What is on the screen: where its middle looks, and how far from the ground
      const { pose } = searched, isUsual = searched.isOver
      view.position.copy(isUsual ? camera.position : pose.position)
      view.quaternion.copy(isUsual ? camera.quaternion : pose.quaternion)
      view.fov = isUsual ? camera.fov : pose.fov
      view.aspect = screen.width / screen.height
      view.setViewOffset(screen.width, screen.height, 0, isUsual ? 0 : -(pose.centreY - 0.5) * screen.height, screen.width, screen.height)
      view.updateMatrixWorld()
      app.moves.push({ quaternion: view.quaternion.clone(), height: Math.log(view.position.length() - 2), centre: isUsual ? 0.5 : pose.centreY, fov: view.fov, at: app.moves.length / FPS })
      if (searched.isShown) {
        const { latitude, longitude } = sky.at(searched.timeOf, searched.time, searched.time, 1000 / FPS)
        app.suns.push(latLonToVector3(latitude, longitude, 1))
      }
      if (plane.visible && plane.material.opacity > 0.5 && searched.closeness > 0.5) {
        const at = plane.position.clone().project(view), x = (at.x + 1) / 2 * screen.width, y = (1 - at.y) / 2 * screen.height
        if (x < 0 || x > screen.width || y < screen.top - 10 || y > screen.bottom + 10) app.hidden.push(`${(app.moves.length / FPS).toFixed(1)} s: ${x.toFixed(0)}, ${y.toFixed(0)}`)
      }
    },
    run(seconds, each) { for (let i = 0; i < seconds * FPS; i++) { each?.(i / FPS); app.step() } },
    /** Until the flight has told everything. */
    finish() { let i = 0; do app.step(); while ((!searched.isTold || searched.isMoving || globeCamera.isMoving) && ++i < 120 * FPS); return i / FPS },
    /** The fastest turn (degrees a second), and the largest change of speed between two frames, for turning and for coming closer. */
    get motion() {
      const turns = [], climbs = [], slides = []
      app.moves.slice(1).forEach((move, i) => {
        turns.push(move.quaternion.angleTo(app.moves[i].quaternion) * 180 / Math.PI * FPS)
        climbs.push((move.height - app.moves[i].height) * FPS)
        slides.push((move.centre - app.moves[i].centre) * FPS)
      })
      const jolt = (speeds) => Math.max(...speeds.slice(1).map((speed, i) => Math.abs(speed - speeds[i])))
      const joltAt = (speeds) => speeds.slice(1).map((speed, i) => Math.abs(speed - speeds[i])).indexOf(jolt(speeds)) / FPS
      return { fastest: Math.max(...turns), fastestAt: turns.indexOf(Math.max(...turns)) / FPS, turn: jolt(turns), turnAt: joltAt(turns), climb: jolt(climbs), climbAt: joltAt(climbs), slide: jolt(slides) }
    },
  }
  return app
}
const look = (app, route) => {
  const view = viewOfRoute(route, LAPTOP)
  app.searched.look(route, { view, viewportScale: 1 })
  app.globeCamera.goTo(view)
}
const isSmooth = (app, { fastest: limit = 70, turn = 3, climb = 0.12 } = {}) => {
  const motion = app.motion
  assert.ok(motion.fastest < limit, `${motion.fastest.toFixed(0)}° a second at ${motion.fastestAt.toFixed(1)} s`)
  assert.ok(motion.turn < turn, `turning changes by ${motion.turn.toFixed(2)}° a second between two frames, at ${motion.turnAt.toFixed(2)} s`)
  assert.ok(motion.climb < climb, `coming closer changes by ${motion.climb.toFixed(3)} between two frames, at ${motion.climbAt.toFixed(2)} s`)
  assert.ok(motion.slide < 0.06, `the middle of the picture changes speed by ${motion.slide.toFixed(3)}`)
  return motion
}

const FLIGHTS = {
  'London to Tokyo': estimated('LHR', 'HND'), 'New York to Milan': estimated('JFK', 'MXP', '2027-06-20T22:00Z'), 'Santiago to Sydney': estimated('SCL', 'SYD'),
  'New York to Singapore': estimated('JFK', 'SIN'), 'London to Sydney': estimated('LHR', 'SYD'), 'Milan to Cape Town': estimated('MXP', 'CPT'),
  'London to Paris': estimated('LHR', 'CDG'), 'Milan to Rome': estimated('LIN', 'FCO', '2027-03-10T17:00Z'), 'Milan to Zurich': estimated('MXP', 'ZRH'),
  'a real flight, London to Tokyo': flown('LHR', 'HND', 13.6), 'a real flight, Amsterdam to London': flown('AMS', 'LHR', 0.9), 'a real flight, Singapore to Milan': flown('SIN', 'MXP', 13),
  'a real flight, Tokyo to Helsinki over the pole': overThePole(),
}
for (const [name, route] of Object.entries(FLIGHTS)) {
  for (const [where, screen] of Object.entries({ 'a laptop': LAPTOP, 'a low window': LOW, 'a phone': PHONE })) {
    const app = createApp(screen)
    app.begin(route)
    let seconds = 0
    check(`${name} on ${where}`, () => {
      seconds = app.finish()
      // Over the pole the camera has to turn a lot on its way to the plane: about 87° a second, for a moment
      const { fastest, turn } = isSmooth(app, name.includes('over the pole') ? { fastest: 90 } : {})
      assert.deepEqual(app.hidden, [], `the plane out of sight: ${app.hidden.slice(0, 4).join('; ')}`)
      if (where === 'a laptop') console.log(`        ${Math.round(route.km)} km in ${seconds.toFixed(0)} s, ${fastest.toFixed(0)}° a second at most, ${turn.toFixed(2)} from one frame to the next`)
    })
    check(`${name} on ${where}: at the end the whole route is in view, level or leaning on an upright screen, and the globe as large as ever`, () => {
      const { width, height, top, bottom } = screen, { camera } = app, seen = []
      camera.updateMatrixWorld()
      for (let i = 0; i <= 10; i++) {
        const at = route.pointAt(i / 10, new THREE.Vector3()).multiplyScalar(2.01), isInFront = at.dot(camera.position) > 4.04
        at.project(camera)
        const x = (at.x + 1) / 2 * width, y = (1 - at.y) / 2 * height
        seen.push({ x, y })
        assert.ok(isInFront && x > 12 && x < width - 12 && y > top && y < bottom - 60, `${i / 10}: ${x.toFixed(0)}, ${y.toFixed(0)}${isInFront ? '' : ', behind the globe'}`)
      }
      const [from, to] = [seen[0], seen.at(-1)]
      if (width > height) {
        assert.ok(Math.abs(to.y - from.y) < 0.02 * Math.abs(to.x - from.x) + 1, `not level: ${from.y.toFixed(0)} to ${to.y.toFixed(0)}`)
        assert.ok(camera.up.y > 0.34 || to.x > from.x, 'neither north is up nor the departure on the left')
      } else {
        // On an upright screen it leans, with the end that is further north on top, or the arrival
        // unless it goes half-way round the world, where an end would go behind the globe
        const northwards = route.headingAt(0.5, new THREE.Vector3()).y
        if (route.km < 12000) assert.ok(Math.abs(to.y - from.y) > 0.5 * Math.abs(to.x - from.x), `hardly leaning: ${from.x.toFixed(0)}, ${from.y.toFixed(0)} to ${to.x.toFixed(0)}, ${to.y.toFixed(0)}`)
        if (route.km < 12000 && (Math.abs(northwards) > 0.25 || Math.abs(northwards) < 0.08)) assert.equal(to.y < from.y, Math.abs(northwards) > 0.15 ? northwards > 0 : true, 'the wrong end is on top')
      }
      const size = sizeOnScreen(camera.position.length(), camera.fov), usual = sizeOnScreen(getFlightScale(route.km).cameraRadius, USUAL_FOV)
      // Half-way round the world, on an upright screen, it is a little smaller, or the names of the airports would be cut
      assert.ok(size > (width > height ? usual : halfOnScreen(width, height) / height * 2 * (route.km < 13500 ? 1 : 0.75)) * 0.985, `the globe is ${(size / usual).toFixed(2)} times its size`)
    })
  }
}

/** How fast the camera turns to the sides while it follows the plane, in degrees a second, and which way it goes on after each turn. */
function turnsBeside(route) {
  const app = createApp(LAPTOP), turns = []
  app.begin(route)
  let before = null
  while (!app.searched.isTold) {
    app.step()
    const { position, quaternion } = app.searched.pose
    if (app.searched.closeness < 1) { before = null; continue }
    const up = position.clone().normalize(), ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion).projectOnPlane(up).normalize()
    if (before) {
      before.ahead.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(before.up, up))
      turns.push(Math.atan2(before.ahead.clone().cross(ahead).dot(up), before.ahead.dot(ahead)) * 180 / Math.PI * 60)
    }
    before = { up, ahead }
  }
  return { fastest: Math.max(...turns.map(Math.abs)), inAll: turns.reduce((sum, turn) => sum + Math.abs(turn), 0) / 60 }
}
check('the camera follows a real flight without taking its turns', () => {
  // Every 500 km the plane turns to the other side, by some 40°
  const straight = estimated('JFK', 'LHR'), at = new THREE.Vector3(), heading = new THREE.Vector3(), count = 24
  const points = Array.from({ length: count + 1 }, (_, i) => {
    straight.pointAt(i / count, at); straight.headingAt(i / count, heading)
    at.addScaledVector(heading.cross(at), i % count ? 0.014 * Math.sin(i * Math.PI / 2.2) : 0).normalize()
    return { lat: Math.asin(at.y) * 180 / Math.PI, lon: Math.atan2(at.z, -at.x) * 180 / Math.PI - 180, timestamp: new Date(straight.leaves + i / count * straight.lasts).toISOString() }
  })
  const real = layOut({ from: place('JFK'), to: place('LHR'), departure: straight.leaves, lasts: straight.lasts, path: createFlownPath(points, 1) })
  const calm = turnsBeside(straight), winding = turnsBeside(real)
  console.log(`        ${winding.inAll.toFixed(0)}° in all and ${winding.fastest.toFixed(0)}° a second at most, ${calm.inAll.toFixed(0)}° and ${calm.fastest.toFixed(0)}° on the shortest line`)
  assert.ok(winding.inAll < calm.inAll + 12 && winding.fastest < calm.fastest + 5)
})

check('the camera goes down to the plane without a jump, also where it turns half-way round', () => {
  Object.assign(AT, { HEL: [60.32, 24.96], DXB: [25.25, 55.36], LAX: [33.94, -118.41], ANC: [61.17, -150], HNL: [21.32, -157.92] })
  for (const [from, to] of [['HEL', 'MXP'], ['ANC', 'HNL'], ['DXB', 'LAX']]) {
    for (const screen of [LAPTOP, PHONE]) {
      const app = createApp(screen)
      app.begin(estimated(from, to))
      app.finish()
      isSmooth(app)
    }
  }
})

check('it takes off soon after Start, and the names stay while the times come back at the end', () => {
  const app = createApp(LAPTOP), route = FLIGHTS['London to Tokyo'], { script } = route
  app.begin(route)
  app.run(1.5)
  assert.ok(app.plane.visible && app.plane.material.opacity === 1 && app.progress > 0, 'the plane is still on the ground after 1.5 s')
  const hoops = () => app.searched.group.children.find(child => child.type === 'Group').children.filter(child => child.geometry?.type === 'TorusGeometry')
  assert.equal(hoops().length, route.changes.length)
  for (const hoop of hoops()) {
    const { position } = hoop.geometry.attributes, at = new THREE.Vector3(), up = hoop.position.clone().normalize()
    for (let i = 0; i < position.count; i++) assert.ok(at.fromBufferAttribute(position, i).applyQuaternion(hoop.quaternion).dot(up) > -0.01, 'a hoop goes below the path')
  }
  while (app.progress < 0.5) app.step()
  assert.ok(hoops().every(hoop => !hoop.visible), 'the times belong to the view from above')
  while (!app.searched.isTold) app.step()
  assert.ok(script.tell[0] - script.flying[1] < 0.5, 'the moon and the aurora wait too long')
  app.run((script.tell[0] - script.flying[1]) / 0.9)
  assert.ok(hoops().every(hoop => hoop.material.opacity > 0.8), 'the times are not back yet when the moon and the aurora begin')
})

check('the place of the path that is pointed at has a hoop too, and those of the sunsets and sunrises step back', () => {
  const app = createApp(LAPTOP), route = FLIGHTS['London to Tokyo'], count = route.changes.length
  app.begin(route)
  while (!app.searched.isTold) app.step()
  while (!app.searched.isOver) app.step()
  app.run(4)
  const hoops = () => app.searched.group.children.find(child => child.type === 'Group').children.filter(child => child.geometry?.type === 'TorusGeometry')
  const before = hoops().map(hoop => hoop.material.opacity)
  for (const u of [0.4, 0.7]) {
    app.searched.flight.light(u, 1, 0.1)
    app.step()
    assert.equal(hoops().length, count + 1)
    const pointed = hoops().at(-1), at = route.pointAt(u, new THREE.Vector3())
    assert.ok(pointed.visible && pointed.material.opacity > 0.99 && pointed.position.clone().normalize().distanceTo(at.normalize()) < 1e-6)
    assert.ok(hoops().slice(0, count).every((hoop, i) => hoop.visible && Math.abs(hoop.material.opacity - 0.5 * before[i]) < 0.01), 'the others are as bright as before')
  }
  app.searched.flight.light(route.changes[0].u, 1, 0.1)
  app.step()
  assert.ok(Math.abs(hoops()[0].material.opacity - before[0]) < 0.01 && hoops()[1].material.opacity < 0.6, 'the sunset lights up when it is pointed at, and only that one')
  app.searched.flight.light(0.5, 0, 0.1)
  app.step()
  assert.equal(hoops().at(-1).visible, false)
  assert.deepEqual(hoops().slice(0, count).map(hoop => hoop.material.opacity), before)
})

check('turning the globe leaves the plane, and Follow Plane goes back to it', () => {
  const app = createApp(LAPTOP)
  app.begin(FLIGHTS['London to Tokyo'])
  app.run(16)
  assert.ok(app.searched.closeness > 0.99)
  app.globeCamera.letGo()
  assert.equal(app.searched.leavePlane(), true)
  Object.assign(app, { isFollowing: false, isTurning: true })
  app.run(6, () => { app.camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.002); app.camera.lookAt(0, 0, 0) })
  assert.equal(app.searched.closeness, 0)
  assert.ok(app.isPlaying && app.progress > 0.2, 'the flight goes on')
  Object.assign(app, { isFollowing: true, isTurning: false })
  app.run(5)
  assert.ok(app.searched.closeness > 0.99)
  isSmooth(app, { fastest: 130, turn: 8, climb: 0.2 })
})

/** Where the plane is on the screen, seen from above, and how large the globe is. */
const fromAbove = ({ camera, plane }, { width, height }) => {
  camera.updateMatrixWorld()
  const at = plane.position.clone().project(camera)
  return { x: (at.x + 1) / 2 * width, y: (1 - at.y) / 2 * height, size: sizeOnScreen(camera.position.length(), camera.fov) }
}
for (const [name, route] of Object.entries({ 'London to Tokyo': FLIGHTS['London to Tokyo'], 'a real flight, Singapore to Milan': FLIGHTS['a real flight, Singapore to Milan'], 'London to Paris': FLIGHTS['London to Paris'] })) {
  for (const [where, screen] of Object.entries({ 'a laptop': LAPTOP, 'a phone': PHONE })) {
    check(`without Follow Plane the globe turns along with the plane, and shows the whole route at the end: ${name} on ${where}`, () => {
      const app = createApp(screen), seen = [], turned = [], before = new THREE.Vector3(), size = sizeOnScreen(viewOfRoute(route, screen).distance, viewOfRoute(route, screen).fov)
      app.begin(route)
      while (app.progress < 0.2) app.step()
      app.isFollowing = false
      app.run(3)
      while (app.progress < 0.7) { before.copy(app.camera.position); app.step(); seen.push(fromAbove(app, screen)); turned.push(before.angleTo(app.camera.position)) }
      if (route.km > 1000) {
        const { width, height } = screen
        for (const at of seen) assert.ok(Math.abs(at.x - width / 2) < 0.12 * width && Math.abs(at.y - 0.37 * height) < 0.12 * height && Math.abs(at.size / size - 1) < 0.01, `the plane at ${at.x.toFixed(0)}, ${at.y.toFixed(0)}, the globe ${(at.size / size).toFixed(2)} times its size`)
        assert.ok(turned.every(turn => turn > 0), 'the globe stands still')
      }
      app.finish()
      const { quaternion, distance } = viewOfRoute(route, screen)
      assert.ok(app.searched.closeness === 0 && app.camera.quaternion.angleTo(quaternion) < 0.001 && Math.abs(app.camera.position.length() - distance) < 0.001, 'not the whole route')
      isSmooth(app, { fastest: 130, turn: 6, climb: 0.2 })
    })
  }
}

/** Where the whole route is on the screen, in shares of its width and height. */
const placesOf = (route, screen) => {
  const { quaternion, distance, fov } = viewOfRoute(route, screen), camera = new THREE.PerspectiveCamera(fov, screen.width / screen.height, 0.01, 1000)
  camera.quaternion.copy(quaternion)
  camera.position.set(0, 0, distance).applyQuaternion(quaternion)
  camera.updateMatrixWorld()
  return Array.from({ length: 61 }, (_, i) => {
    const at = route.pointAt(i / 60, new THREE.Vector3()), isSeen = at.angleTo(camera.position) < Math.acos(2 / distance)
    at.multiplyScalar(2.01).project(camera)
    return { x: (at.x + 1) / 2, y: (1 - at.y) / 2, isSeen }
  })
}
for (const [where, screen] of Object.entries({ 'a laptop': LAPTOP, 'a small laptop': { width: 1190, height: 690 }, 'a phone': PHONE })) {
  check(`a path over the pole is in the middle of the picture, the departure on the left, clear of the panel: on ${where}`, () => {
    const places = placesOf(overThePole(), screen), xs = places.map(({ x }) => x), ys = places.map(({ y }) => y)
    const top = Math.min(...ys), bottom = Math.max(...ys), panel = screen === PHONE ? 0.62 : 1 - 330 / screen.height
    assert.ok(places.every(({ isSeen }) => isSeen), 'some of it is behind the globe')
    assert.ok(xs[0] < 0.35 && xs.at(-1) > 0.65, `from ${xs[0].toFixed(2)} to ${xs.at(-1).toFixed(2)}`)
    assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 0.5) < 0.03, 'not in the middle, from left to right')
    assert.ok(top > 0.15 && bottom < panel, `between ${top.toFixed(2)} and ${bottom.toFixed(2)} of the height`)
    if (screen !== PHONE) assert.ok(Math.abs(ys[0] - ys.at(-1)) < 0.01, 'its ends are not level')
  })
}

check('from above: Pause, the slider, turning the globe, and back to the plane', () => {
  const app = createApp(LAPTOP), isAtPlane = () => { const { x, y } = fromAbove(app, LAPTOP); return Math.abs(x - 720) < 170 && Math.abs(y - 303) < 100 }
  app.begin(FLIGHTS['London to Tokyo'])
  app.run(12)
  app.isFollowing = false
  app.run(4)
  app.isPlaying = false
  app.run(3)
  const paused = app.camera.position.clone()
  app.run(1)
  assert.ok(paused.distanceTo(app.camera.position) < 1e-6 && isAtPlane(), 'the globe goes on turning')
  app.isScrubbing = true
  app.run(2, seconds => { app.progress = 0.4 + 0.2 * seconds })
  app.isScrubbing = false; app.isPlaying = false
  app.run(3)
  assert.ok(isAtPlane(), 'the plane is out of the middle after the slider has moved')
  app.isPlaying = true
  app.run(0.5)
  app.globeCamera.letGo()
  assert.equal(app.searched.leavePlane(), false)
  isSmooth(app, { fastest: 160, turn: 9, climb: 0.2 })
  app.isTurning = true
  app.run(1, () => { app.camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.015); app.camera.lookAt(0, 0, 0) })
  app.isTurning = false
  const left = app.camera.position.clone()
  app.moves = []
  app.run(2)
  assert.ok(left.distanceTo(app.camera.position) < 1e-6 && !isAtPlane(), "the globe doesn't stay where it was turned to")
  app.isPlaying = true
  app.run(3)
  assert.ok(isAtPlane() || app.progress > 0.85, "the globe doesn't go back to the plane")
  app.finish()
  app.progress = 0; app.isPlaying = true
  app.run(5)
  assert.ok(app.progress > 0 && isAtPlane(), 'played again, it is not with the plane')
  app.isFollowing = true
  app.run(8)
  assert.ok(app.searched.closeness === 1 && !app.globeCamera.isRiding)
  isSmooth(app, { fastest: 160, turn: 9, climb: 0.2 })
})

check('the slider lifts the camera, and Play goes back down', () => {
  const app = createApp(LAPTOP)
  app.begin(FLIGHTS['London to Tokyo'])
  app.run(16)
  app.isScrubbing = true
  app.run(2, seconds => { app.progress = 0.3 + 0.25 * seconds })
  app.isScrubbing = false; app.isPlaying = false
  app.run(5)
  assert.equal(app.searched.closeness, 0)
  assert.ok(Math.abs(app.progress - 0.8) < 0.01)
  app.isPlaying = true
  app.run(1)
  isSmooth(app, { fastest: 150, turn: 12, climb: 0.2 })
})

check('Play at the end starts again, and the sun goes back smoothly', () => {
  const app = createApp(LAPTOP)
  app.begin(FLIGHTS['London to Paris'])
  app.finish()
  app.progress = 0; app.isPlaying = true
  app.run(0.2)
  assert.ok(app.progress === 0 && !app.searched.isTold)
  app.finish()
  assert.equal(app.progress, 1)
  isSmooth(app)
  const steps = app.suns.slice(1).map((sun, i) => sun.angleTo(app.suns[i]) * 180 / Math.PI)
  assert.ok(Math.max(...steps) < 3, `the sun jumps ${Math.max(...steps).toFixed(1)}°`)
})

check('another date in mid-flight: up from the plane, then the estimated route', () => {
  const app = createApp(LAPTOP)
  app.begin(FLIGHTS['London to Tokyo'])
  app.run(16)
  app.searched.clear()
  look(app, estimated('LHR', 'HND', '2027-09-15T11:00Z'))
  Object.assign(app, { progress: 0, isPlaying: false })
  assert.equal(app.searched.time, Date.parse('2027-09-15T11:00Z'))
  app.run(6)
  assert.equal(app.searched.closeness, 0)
  assert.equal(app.searched.group.children.filter(child => child.type === 'Group').length, 1, 'the old flight is gone')
  isSmooth(app, { fastest: 130, turn: 8, climb: 0.2 })
})

check('the same route on another date takes its place without moving', () => {
  const app = createApp(LAPTOP), dates = ['2027-01-15T11:00Z', '2027-02-15T11:00Z', '2027-09-15T11:00Z']
  dates.forEach(date => { app.searched.clear(); look(app, estimated('LHR', 'CDG', date)); app.run(1) })
  assert.equal(app.searched.time, Date.parse(dates[2]))
  assert.equal(app.searched.group.children.filter(child => child.type === 'Group').length, 1)
})

check('from one route or city to another the globe turns evenly, and north is up again at the end', () => {
  const app = createApp(LAPTOP), names = ['New York to Singapore', 'Santiago to Sydney', 'London to Paris', 'Milan to Cape Town']
  app.run(0.2)
  for (const name of names) { app.searched.clear(); look(app, FLIGHTS[name]); app.run(1); }      // before it has arrived
  app.searched.clear()
  app.globeCamera.goTo(viewFrom(app.camera.position, { distance: 3.5 }))
  app.run(7)
  isSmooth(app, { fastest: 130, turn: 3 })
  assert.ok(app.camera.up.y > 0.999 && app.camera.fov === USUAL_FOV && Math.abs(app.camera.position.length() - 3.5) < 0.001)
})

console.log(failures === 0 ? '\nAll searched flight checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
