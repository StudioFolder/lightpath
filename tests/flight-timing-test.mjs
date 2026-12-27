/**
 * Shared links, flight-mode timing and moon stat. Run with:
 *   node tests/flight-timing-test.mjs
 *
 * The AF80 fixture is a real /api/flight-lookup response (December 2026).
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildRoutePath, parseUrlDeparture } from '../src/utils/flightUrl.js'
import { createTimeToPath, interpolateTimestamp, trimToAirborne } from '../src/utils/routeInterpolation.js'
import { computeMoonSummary } from '../src/utils/solarUtils.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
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

console.log('Flight-mode timing (AF80)')
const lookup = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/AF80-lookup.json'), 'utf8'))
const { events, totalDurationMs } = trimToAirborne(lookup.events, lookup.totalDurationMs)
check('the flight starts at take-off and ends at landing', () => {
  assert.equal(events[0].type, 'takeoff')
  assert.equal(events[0].offsetMs, 0)
  assert.equal(events.at(-1).type, 'landed')
  assert.equal(events.at(-1).offsetMs, totalDurationMs)
  assert.equal(totalDurationMs, 43405000 - 2529000)
})
check('without take-off and landing events nothing is trimmed', () => {
  const bare = lookup.events.filter(e => e.type !== 'takeoff' && e.type !== 'landed')
  const result = trimToAirborne(bare, lookup.totalDurationMs)
  assert.equal(result.totalDurationMs, lookup.totalDurationMs)
  assert.equal(result.events.length, bare.length)
})

// Control points with plain great-circle distances: enough to test the clock
const km = (a, b) => {
  const r = Math.PI / 180
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
const departure = Date.UTC(2026, 11, 27, 9, 53)
const points = [
  { lat: 49.0097, lon: 2.5479, offsetMs: 0 },
  ...events.filter(e => e.lat != null),
  { lat: 37.6189, lon: -122.375, offsetMs: totalDurationMs },
].map(p => ({ lat: p.lat, lon: p.lon, timestamp: new Date(departure + p.offsetMs).toISOString() }))
const cumulative = points.map((_, i) => points.slice(1, i + 1).reduce((sum, p, j) => sum + km(points[j], p), 0))
const fractions = cumulative.map(d => d / cumulative.at(-1))
const timeToPath = createTimeToPath(points, fractions)

check('the clock and the plane\'s position agree along the whole flight', () => {
  let worst = 0, worstEven = 0
  for (let p = 0; p <= 1.0001; p += 0.01) {
    const clock = departure + Math.min(p, 1) * totalDurationMs
    worst = Math.max(worst, Math.abs(interpolateTimestamp(points, timeToPath(p), fractions).getTime() - clock))
    worstEven = Math.max(worstEven, Math.abs(interpolateTimestamp(points, Math.min(p, 1), fractions).getTime() - clock))
  }
  console.log(`        worst gap ${(worst / 1000).toFixed(1)} s (${(worstEven / MIN).toFixed(0)} min if the plane moved at an even speed)`)
  assert.ok(worst < 1000)
})
check('the plane only ever moves forwards, from 0 to 1', () => {
  assert.equal(timeToPath(0), 0)
  assert.equal(timeToPath(1), 1)
  for (let p = 0.001; p <= 1; p += 0.001) assert.ok(timeToPath(p) >= timeToPath(p - 0.001))
})
check('two events at the same moment don\'t break the clock', () => {
  const twin = [0, 10, 10, 20].map((m, i) => ({ timestamp: new Date(departure + m * MIN).toISOString(), i }))
  const f = createTimeToPath(twin, [0, 0.4, 0.5, 1])
  for (const p of [0.25, 0.5, 0.75]) assert.ok(Number.isFinite(f(p)))
  assert.ok(f(0.51) >= 0.5)
})

console.log('Moon stat')
// Great-circle flight at the app's 750 km/h
const fly = (from, to, departureUtc, count = 500) => {
  const r = Math.PI / 180
  const start = Date.parse(departureUtc)
  const distance = km(from, to), angle = distance / 6371, dur = distance / 750 * 60 * MIN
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
  const m = fly(MXP, JFK, '2027-08-02T07:00:00Z') // day of the total solar eclipse; v1.0.5 said 3h 6m
  assert.ok(m.illumination < 0.01)
  assert.equal(m.windowVisibleMs, 0)
  assert.ok(m.perPoint.some(p => p.viewability >= 0.5), 'the moon line keeps its geometry')
})
check('a full moon still counts', () => {
  const m = fly(LHR, SIN, '2026-08-28T20:00:00Z')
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
