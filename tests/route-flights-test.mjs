/**
 * The flights of a route: the list, how long it is saved, and the path of a flight picked from
 * it. Run with:
 *   node tests/route-flights-test.mjs
 *
 * FR24, Redis and the clock are faked, so this needs no network and spends no credits.
 */
import assert from 'node:assert/strict'

process.env.KV_REST_API_URL = 'https://redis.test'
process.env.KV_REST_API_TOKEN = 'test'
process.env.FR24_API_TOKEN = 'test'
process.env.FR24_DAILY_CREDITS = '120'

const DAY = 24 * 60 * 60 * 1000
const realNow = Date.now
let later = 0
Date.now = () => realNow() + later

const store = new Map()
const get = (k) => { const e = store.get(k); return e && e.until > Date.now() ? e.v : null }
const COMMANDS = {
  GET: get,
  SET: (k, v, ex, s) => { store.set(k, { v, until: Date.now() + (ex ? s * 1000 : Infinity) }); return 'OK' },
  INCR: (k) => COMMANDS.INCRBY(k, 1),
  INCRBY: (k, n) => { const v = Number(get(k) ?? 0) + Number(n); store.set(k, { v, until: Infinity }); return v },
  EXPIRE: () => 1,
}
const run = ([name, ...args]) => ({ result: COMMANDS[String(name).toUpperCase()](...args) })
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
let calls = [], fr24 = {}
globalThis.fetch = async (url, init) => {
  const { hostname, pathname, searchParams } = new URL(url)
  if (hostname === 'redis.test') {
    const body = JSON.parse(init.body)
    return json(Array.isArray(body[0]) ? body.map(run) : run(body))
  }
  calls.push({ path: pathname.replace('/api', ''), ...Object.fromEntries(searchParams) })
  const { body, status, credits } = fr24[pathname.replace('/api', '')]
  return json(body, status, credits == null ? {} : { 'x-fr24-credits-consumed': String(credits) })
}

const [{ default: listHandler }, { default: lookupHandler }] = [await import('../api/route-flights.js'), await import('../api/flight-lookup.js')]
const ask = async (handler, query) => {
  calls = []
  const res = { status(code) { this.code = code; return this }, json(body) { this.body = body; return this } }
  await handler({ query, headers: { 'x-forwarded-for': '1.1.1.1' } }, res)
  return res
}
const list = (from, to) => ask(listHandler, { from, to })
const lookup = (flight, route) => ask(lookupHandler, { flight, route })

const flown = (flight, day, extra) => ({
  fr24_id: `${flight}-${day}`, flight, orig_icao: 'AAAA', dest_icao: 'BBBB', dest_icao_actual: 'BBBB', flight_ended: true,
  datetime_takeoff: `2027-01-${day}T09:00:00Z`, datetime_landed: `2027-01-${day}T11:05:00Z`, ...extra,
})
const track = [0, 60, 120].map((min, i) => ({ timestamp: `2027-01-15T${String(9 + min / 60).padStart(2, '0')}:00:00Z`, lat: 45 + i, lon: 5 * i, alt: 1000 }))
const normal = {
  '/flight-summary/light': { credits: 14, body: { data: [
    flown('LP100', 16, { flight_ended: false, datetime_landed: null }), flown('LP200', 16), flown('LP100', 15), flown('LP100', 14),
    flown(null, 14), flown('LP300', 14, { dest_icao_actual: 'CCCC' }),
  ] } },
  '/flight-tracks': { credits: 40, body: [{ tracks: track }] },
}

let failures = 0
const check = async (name, fn) => {
  store.clear()
  later = 0
  fr24 = structuredClone(normal)
  try {
    await fn()
    console.log(`  ok    ${name}`)
  } catch (err) {
    failures++
    console.error(`  FAIL  ${name}: ${err.message}`)
  }
}

console.log('The list')
await check('has each number once, with its latest completed flight', async () => {
  const { code, body } = await list('MXP', 'JFK')
  assert.equal(code, 200)
  assert.deepEqual(body.flights, [
    { flight: 'LP200', takeoff: '2027-01-16T09:00:00.000Z', durationMins: 125 },
    { flight: 'LP100', takeoff: '2027-01-15T09:00:00.000Z', durationMins: 125 },
  ])
  assert.equal(calls[0].routes, 'MXP-JFK')
})
await check('is saved for a week, in each direction', async () => {
  await list('MXP', 'JFK')
  later = 6.9 * DAY
  await list('mxp', 'jfk')
  assert.equal(calls.length, 0)
  await list('JFK', 'MXP')
  assert.equal(calls.length, 1)
  later = 7.1 * DAY
  await list('MXP', 'JFK')
  assert.equal(calls.length, 1)
})
await check('stays in use when a new one can\'t be had, for 30 days at most', async () => {
  await list('MXP', 'JFK')
  fr24['/flight-summary/light'] = { status: 500, body: {} }
  later = 29 * DAY
  const old = await list('MXP', 'JFK')
  assert.equal(old.code, 200)
  assert.equal(old.body.flights.length, 2)
  later = 31 * DAY
  assert.equal((await list('MXP', 'JFK')).code, 500)
})
await check('an empty list is tried again the next day', async () => {
  fr24['/flight-summary/light'] = { body: { data: [] }, credits: 1 }
  assert.deepEqual((await list('LIN', 'JFK')).body.flights, [])
  later = 0.9 * DAY
  await list('LIN', 'JFK')
  assert.equal(calls.length, 0)
  later = 1.1 * DAY
  await list('LIN', 'JFK')
  assert.equal(calls.length, 1)
})
await check('lists count towards the daily limit', async () => {
  fr24['/flight-summary/light'].credits = 40
  const codes = []
  for (const to of ['JFK', 'EWR', 'LGA', 'BOS']) codes.push((await list('MXP', to)).code)
  assert.deepEqual(codes, [200, 200, 200, 429])
  assert.equal((await list('MXP', 'JFK')).code, 200)
})
await check('anything but two different airports never reaches FR24', async () => {
  for (const [from, to] of [['MXP', 'MXP'], ['MX', 'JFK'], ['MXP', undefined], ['MXP', 'JFK,AMS-LHR']]) assert.equal((await list(from, to)).code, 400)
  assert.equal(calls.length, 0)
})

console.log('A flight picked from it')
await check('is found without a second search', async () => {
  await list('MXP', 'JFK')
  const { body } = await lookup('LP100', 'MXP-JFK')
  assert.deepEqual(calls, [{ path: '/flight-tracks', flight_id: 'LP100-15' }])
  assert.equal(body.data.summary.flight, 'LP100')
  assert.ok(body.data.path.length > 0)
  assert.equal((await lookup('LP100', 'MXP-JFK')).body.cached, true)
})
await check('is the leg between these airports, not another with the same number', async () => {
  fr24['/flight-summary/light'].body.data = [flown('LP100', 16, { fr24_id: 'other-leg', orig_icao: 'BBBB', dest_icao: 'DDDD' })]
  await lookup('LP100')
  assert.equal(calls.at(-1).flight_id, 'other-leg')
  fr24['/flight-summary/light'].body.data = [flown('LP100', 15)]
  await list('MXP', 'JFK')
  await lookup('LP100', 'MXP-JFK')
  assert.equal(calls.at(-1)?.flight_id, 'LP100-15')
})
await check('costs nothing when the Flight panel has looked it up before', async () => {
  fr24['/flight-summary/light'].body.data = [flown('LP100', 15)]
  await lookup('LP100')
  await list('MXP', 'JFK')
  assert.equal((await lookup('LP100', 'MXP-JFK')).body.cached, true)
  assert.equal(calls.length, 0)
})
await check('is searched by number when the list is gone', async () => {
  await lookup('LP100', 'MXP-JFK')
  assert.deepEqual(calls.map(c => c.path), ['/flight-summary/light', '/flight-tracks'])
})

console.log(failures === 0 ? '\nAll route flight checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
