/**
 * Shared links, flight-mode timing and moon stat. Run with:
 *   node tests/flight-timing-test.mjs
 *
 * The flight and its track are invented. Don't add real FR24 responses to the
 * repo: their terms forbid sharing raw data or keeping it beyond 30 days.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildRoutePath, parseUrlDeparture } from '../src/utils/flightUrl.js'
import { createFlownPath } from '../src/utils/routeInterpolation.js'
import { computeMoonSummary } from '../src/utils/solarUtils.js'
import * as THREE from 'three'
import { latLonToVector3 } from '../src/utils/geoUtils.js'
import { estimateFlightHours } from '../src/utils/flightTime.js'
import { trackToPath } from '../api/_track.js'

const MIN = 60_000
let failures = 0
const check = (name, fn) => {
  try {
    fn()
    console.log(`  ok    ${name}`)
  } catch (err) {
    failures++
    console.error(`  FAIL  ${name}: ${err.message}`)
  }
}

// Re-run this file in another timezone, printing how it reads a link
if (process.argv[2] === 'read') {
  console.log(parseUrlDeparture(process.argv[3], process.argv[4])?.toISOString())
  process.exit(0)
}
const readIn = (tz, date, time) => execFileSync(process.execPath, [fileURLToPath(import.meta.url), 'read', date, time], {
  env: { ...process.env, TZ: tz },
  encoding: 'utf8',
}).trim()

console.log('Shared links')
const ZONES = ['Europe/Rome', 'America/New_York', 'Asia/Tokyo', 'Pacific/Auckland']
check('a new link opens at the same instant everywhere', () => {
  const [, , , date, time] = buildRoutePath('MXP', 'JFK', new Date('2027-01-15T13:00:00Z')).split('/')
  for (const tz of ZONES) assert.equal(readIn(tz, date, time), '2027-01-15T13:00:00.000Z', tz)
})
check('a departure just after local midnight keeps its date', () => {
  const [, , , date, time] = buildRoutePath('MXP', 'JFK', new Date('2027-06-14T22:30:00Z')).split('/')
  assert.equal(readIn('Europe/Rome', date, time), '2027-06-14T22:30:00.000Z')
})
check('old links without Z still read in the viewer\'s timezone', () => {
  assert.equal(readIn('Europe/Rome', '2027-01-15', '1400'), '2027-01-15T13:00:00.000Z')
  assert.equal(readIn('America/New_York', '2027-01-15', '1400'), '2027-01-15T19:00:00.000Z')
})
check('flight-number links are UTC with or without Z', () => {
  for (const time of ['0953', '0953Z']) {
    assert.equal(parseUrlDeparture('2026-12-27', time, { assumeUtc: true }).toISOString(), '2026-12-27T09:53:00.000Z')
  }
})
check('invalid dates and times are rejected', () => {
  for (const [d, t] of [['foo', 'bar'], ['2027-13-45', '1200Z'], ['2027-01-15', '2560Z'], [undefined, undefined]]) {
    assert.equal(parseUrlDeparture(d, t), null, `${d} ${t}`)
  }
})

console.log('Flight-mode timing')
const km = (a, b) => {
  const r = Math.PI / 180
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
// An invented flight from 48N 2E to 38N 122W by way of Greenland: 20 minutes of
// taxiing, slow climb and descent, one point a minute, an hour out of coverage and,
// on request, three laps of a holding loop before landing
const departure = Date.UTC(2027, 0, 15, 9, 0)
const TAXI = 20, AIR = 660
const LEG_ENDS = [{ lat: 48, lon: 2 }, { lat: 38, lon: -122 }]
const LEGS = [[0, 48, 2], [30, 50, 0], [240, 68, -30], [480, 60, -100], [630, 40, -121], [660, 38, -122]]
const positionAt = (min) => {
  const i = Math.max(0, LEGS.findIndex(([m], j) => j > 0 && min <= m) - 1)
  const [m0, lat0, lon0] = LEGS[i], [m1, lat1, lon1] = LEGS[i + 1]
  const t = (min - m0) / (m1 - m0)
  return { lat: lat0 + t * (lat1 - lat0), lon: lon0 + t * (lon1 - lon0) }
}
const iso = (min) => new Date(departure + min * MIN).toISOString().replace('.000Z', 'Z')
const recordTrack = (hold = 0) => {
  const points = []
  for (let min = -TAXI; min <= AIR + 5; min++) {
    if (min > 300 && min < 360) continue
    const airborne = min >= 0 && min <= AIR
    points.push({ timestamp: iso(min + (min > 640 ? hold : 0)), ...positionAt(Math.min(Math.max(min, 0), AIR)), alt: airborne ? 1000 + min : 0 })
    if (min === 640) {
      const { lat, lon } = positionAt(640)
      for (let h = 0.5; h < hold; h += 0.5) {
        const a = h / 6 * 2 * Math.PI // one lap in 6 minutes, 0.3 degrees wide
        points.push({ timestamp: iso(640 + h), lat: lat - 0.15 * Math.sin(a), lon: lon + 0.15 * (1 - Math.cos(a)), alt: 3000 })
      }
    }
  }
  return points
}
const track = recordTrack()
const { path: route, totalDurationMs } = trackToPath(track, iso(0), iso(AIR))

check('the flight starts at take-off and ends at landing', () => {
  assert.equal(route[0].offsetMs, 0)
  assert.equal(route.at(-1).offsetMs, AIR * MIN)
  assert.equal(totalDurationMs, AIR * MIN)
  assert.ok(km(route[0], LEG_ENDS[0]) < 1 && km(route.at(-1), LEG_ENDS[1]) < 1)
})
check('without take-off and landing times the recorded track stands in', () => {
  const bare = trackToPath(track, null, null)
  assert.equal(bare.path[0].offsetMs, 0)
  assert.equal(bare.totalDurationMs, (AIR + 5) * MIN)
})
check('the plane is close to its recorded position throughout', () => {
  const errors = track.filter(p => p.alt > 0).map(p => {
    const ms = Date.parse(p.timestamp) - departure
    const i = Math.max(1, route.findIndex(r => r.offsetMs >= ms))
    const a = route[i - 1], b = route[i], t = (ms - a.offsetMs) / (b.offsetMs - a.offsetMs)
    const angle = km(a, b) / 6371, r = Math.PI / 180
    const xyz = q => [Math.cos(q.lat * r) * Math.cos(q.lon * r), Math.cos(q.lat * r) * Math.sin(q.lon * r), Math.sin(q.lat * r)]
    const [x, y, z] = xyz(a).map((v, k) => (Math.sin((1 - t) * angle) * v + Math.sin(t * angle) * xyz(b)[k]) / Math.sin(angle))
    return km(p, { lat: Math.asin(Math.min(1, z)) / r, lon: Math.atan2(y, x) / r })
  })
  const mean = errors.reduce((sum, e) => sum + e, 0) / errors.length
  console.log(`        ${track.length} points down to ${route.length}, mean error ${mean.toFixed(0)} km, worst ${Math.max(...errors).toFixed(0)} km`)
  assert.ok(mean < 50)
})
check('time only moves forwards and the points are evenly spaced', () => {
  const steps = route.slice(1).map((p, i) => km(route[i], p))
  assert.ok(Math.max(...steps) / Math.min(...steps) < 1.1)
  for (let i = 1; i < route.length; i++) assert.ok(route[i].offsetMs > route[i - 1].offsetMs)
})
check('holding loops don\'t spin the plane, but their time counts', () => {
  const HOLD = 18
  const held = trackToPath(recordTrack(HOLD), iso(0), iso(AIR + HOLD))
  const heading = (a, b) => Math.atan2((b.lon - a.lon) * Math.cos(a.lat * Math.PI / 180), b.lat - a.lat) * 180 / Math.PI
  const turning = ({ path: p }) => p.slice(2).reduce((sum, _, i) => {
    const turn = heading(p[i + 1], p[i + 2]) - heading(p[i], p[i + 1])
    return sum + Math.abs((turn + 540) % 360 - 180)
  }, 0)
  assert.equal(held.totalDurationMs, (AIR + HOLD) * MIN)
  assert.ok(Math.abs(turning(held) - turning({ path: route })) < 20, `${turning(held).toFixed(0)}° against ${turning({ path: route }).toFixed(0)}°`)
})
check('short flights get fewer points than long ones', () => {
  const short = track.filter(p => p.alt > 0).slice(0, 60)
  assert.equal(trackToPath(short, null, null).path.length, 15)
  assert.ok(route.length > 25)
})
check('tracks that are empty or have broken points give no path, not a crash', () => {
  assert.deepEqual(trackToPath([], iso(0), iso(AIR)).path, [])
  assert.deepEqual(trackToPath([track[30]], null, null).path, [])
  assert.equal(trackToPath([{ timestamp: 'x', lat: null, lon: 1 }, ...track], iso(0), iso(AIR)).path.length, route.length)
})

const points = route.map(p => ({ lat: p.lat, lon: p.lon, timestamp: new Date(departure + p.offsetMs).toISOString() }))
const flown = createFlownPath(points, 1)

check('the clock and the plane\'s position agree along the whole flight', () => {
  let worst = 0, worstEven = 0
  for (let p = 0; p <= 1; p += 0.01) {
    worst = Math.max(worst, Math.abs(flown.shareAt(flown.placeAt(p)) - p) * totalDurationMs)
    worstEven = Math.max(worstEven, Math.abs(flown.shareAt(p) - p) * totalDurationMs)
  }
  console.log(`        worst gap ${(worst / 1000).toFixed(1)} s (${(worstEven / MIN).toFixed(0)} min if the plane moved at an even speed)`)
  assert.ok(worst < 60_000)
})
check('the plane is at each track point when the track says so', () => {
  for (const { lat, lon, timestamp } of points) {
    const at = flown.pointAt(flown.placeAt((Date.parse(timestamp) - departure) / totalDurationMs), new THREE.Vector3())
    const off = at.angleTo(latLonToVector3(lat, lon, 1)) * 6371
    assert.ok(off < 3, `${off.toFixed(1)} km away at ${timestamp}`)
  }
})
check('its length is that of the track', () => {
  const length = points.slice(1).reduce((sum, p, i) => sum + km(points[i], p), 0)
  assert.ok(Math.abs(flown.km / length - 1) < 0.01, `${flown.km.toFixed(0)} km for ${length.toFixed(0)}`)
})
check('the plane only ever moves forwards, from 0 to 1, without sudden changes of speed', () => {
  assert.equal(flown.placeAt(0), 0)
  assert.equal(flown.placeAt(1), 1)
  let before = null
  for (let p = 0.001; p <= 1; p += 0.001) {
    const speed = (flown.placeAt(p) - flown.placeAt(p - 0.001)) / 0.001
    assert.ok(speed >= 0)
    if (before !== null) assert.ok(Math.abs(speed - before) < 0.12, `from ${before.toFixed(2)} to ${speed.toFixed(2)} at ${p.toFixed(3)}`)
    before = speed
  }
})
check('two events at the same moment don\'t break the clock', () => {
  const twin = [0, 10, 10, 20].map((m, i) => ({ lat: 45, lon: i * 5, timestamp: new Date(departure + m * MIN).toISOString() }))
  const { placeAt } = createFlownPath(twin, 1)
  for (const p of [0, 0.25, 0.5, 0.75, 1]) assert.ok(Number.isFinite(placeAt(p)))
})

console.log('Estimated time')
{
  const PLACES = {
    AMS: [52.3086, 4.7639], LHR: [51.4706, -0.4619], CDG: [49.0128, 2.55], MXP: [45.6306, 8.7281], JFK: [40.6398, -73.7789], LAX: [33.9425, -118.408],
    SEA: [47.449, -122.309], SIN: [1.3502, 103.994], AKL: [-37.0081, 174.792], MNL: [14.5086, 121.02], HNL: [21.3187, -157.922], GIG: [-22.81, -43.2506], BOG: [4.7016, -74.1469],
  }
  const [JANUARY, JULY] = ['2027-01-15T12:00:00Z', '2027-07-15T12:00:00Z']
  const minutes = (from, to, when = JANUARY) => {
    const [a, b] = [from, to].map(code => ({ lat: PLACES[code][0], lon: PLACES[code][1] }))
    return Math.round(estimateFlightHours(a, b, when) * 60)
  }
  check('close to the time that flights really take', () => {
    // The middle of a month of flights in the United States, and Flightradar24's averages for whole years
    const recorded = [['JFK', 'LAX', JANUARY, 343, 15], ['JFK', 'LAX', JULY, 310, 15], ['SEA', 'JFK', JANUARY, 275, 15], ['JFK', 'SEA', JULY, 326, 15],
      ['JFK', 'LHR', '2027-04-15', 373, 15], ['JFK', 'MNL', '2027-04-15', 973, 40], ['AKL', 'JFK', '2027-04-15', 920, 40]]
    for (const [from, to, when, real, within] of recorded) {
      assert.ok(Math.abs(minutes(from, to, when) - real) <= within, `${from}–${to}: ${minutes(from, to, when)} min instead of ${real}`)
    }
  })
  check('with the wind is faster than against it, most of all in winter', () => {
    const against = (from, to, when) => minutes(from, to, when) - minutes(to, from, when)
    assert.ok(against('LHR', 'JFK', JANUARY) > 60 && against('CDG', 'LAX', JANUARY) > 20)
    assert.ok(against('LHR', 'JFK', JANUARY) > against('LHR', 'JFK', JULY) && against('LHR', 'JFK', JULY) > 30)
    assert.ok(Math.abs(against('BOG', 'GIG', JULY)) < 40)      // no jet stream there
  })
  check('the year has no jumps, and no place breaks it', () => {
    const year = Array.from({ length: 731 }, (_, day) => minutes('MXP', 'JFK', Date.UTC(2027, 0, 1 + day)))
    assert.ok(year.slice(1).every((value, i) => Math.abs(value - year[i]) <= 1))
    for (const [from, to] of [[[90, 0], [-90, 0]], [[0, 0], [0, 180]], [[10, 20], [10, 20]], [[51, 179.9], [52, -179.9]], [[89.9, 10], [80, -170]], [[-77.8, 166.7], [-43.5, 172.5]]]) {
      const hours = estimateFlightHours({ lat: from[0], lon: from[1] }, { lat: to[0], lon: to[1] }, null)      // null: before there is a date
      assert.ok(hours >= 0.25 && hours < 27, `${from} to ${to}: ${hours}`)
    }
  })
  console.log(`        LHR–JFK ${minutes('LHR', 'JFK')} min in January, ${minutes('LHR', 'JFK', JULY)} in July; back ${minutes('JFK', 'LHR')} and ${minutes('JFK', 'LHR', JULY)}. AMS–LHR ${minutes('AMS', 'LHR')}`)
}

console.log('Moon stat')
// Great-circle flight with the app's estimated time
const flyDirect = (from, to, departureUtc, count = 500) => {
  const r = Math.PI / 180
  const start = Date.parse(departureUtc)
  const distance = km(from, to), angle = distance / 6371, dur = estimateFlightHours(from, to, departureUtc) * 60 * MIN
  const xyz = p => [Math.cos(p.lat * r) * Math.cos(p.lon * r), Math.cos(p.lat * r) * Math.sin(p.lon * r), Math.sin(p.lat * r)]
  const a = xyz(from), b = xyz(to)
  const pts = Array.from({ length: count }, (_, i) => {
    const f = (i + 0.5) / count
    const [x, y, z] = a.map((v, k) => (Math.sin((1 - f) * angle) * v + Math.sin(f * angle) * b[k]) / Math.sin(angle))
    return { lat: Math.atan2(z, Math.hypot(x, y)) / r, lon: Math.atan2(y, x) / r, time: new Date(start + f * dur) }
  })
  return computeMoonSummary(pts, start, dur)
}
const MXP = { lat: 45.6306, lon: 8.7281 }, JFK = { lat: 40.6394, lon: -73.7793 }
const LHR = { lat: 51.4707, lon: -0.4599 }, SIN = { lat: 1.3502, lon: 103.994 }
check('a new moon is never counted as visible', () => {
  const m = flyDirect(MXP, JFK, '2027-08-02T07:00:00Z') // day of the total solar eclipse; v1.0.5 said 3h 6m
  assert.ok(m.illumination < 0.01)
  assert.equal(m.windowVisibleMs, 0)
  assert.ok(m.perPoint.some(p => p.viewability >= 0.5), 'the moon line keeps its geometry')
})
check('a full moon still counts', () => {
  const m = flyDirect(LHR, SIN, '2026-08-28T20:00:00Z')
  console.log(`        LHR–SIN, ${m.phaseName}: ${(m.windowVisibleMs / MIN / 60).toFixed(1)} h`)
  assert.ok(m.windowVisibleMs > 3 * 60 * MIN)
})
check('per-sample durations are used when given', () => {
  const start = Date.parse('2027-01-22T18:00:00Z'), dur = 8 * 60 * MIN, n = 100
  const pts = Array.from({ length: n }, (_, i) => ({ lat: 45 - 0.05 * i, lon: 8 - 0.8 * i, time: new Date(start + (i + 0.5) / n * dur) }))
  const even = computeMoonSummary(pts, start, dur)
  const same = computeMoonSummary(pts.map(p => ({ ...p, durationMs: dur / n })), start, dur)
  assert.ok(Math.abs(even.windowVisibleMs - same.windowVisibleMs) < 1)
})

console.log(failures === 0 ? '\nAll flight timing checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
