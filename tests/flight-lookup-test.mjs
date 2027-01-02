/**
 * The flight lookup endpoint: caching and the daily credit limit. Run with:
 *   node tests/flight-lookup-test.mjs
 *
 * FR24 and Redis are both faked, so this needs no network and spends no credits.
 */
import assert from 'node:assert/strict'

process.env.KV_REST_API_URL = 'https://redis.test'
process.env.KV_REST_API_TOKEN = 'test'
process.env.FR24_API_TOKEN = 'test'
process.env.FR24_DAILY_CREDITS = '100'

const store = new Map()
const calls = []
let fr24 = {}
let isRedisDown = false
const COMMANDS = {
  GET: (k) => store.get(k) ?? null,
  SET: (k, v) => { store.set(k, v); return 'OK' },
  INCR: (k) => COMMANDS.INCRBY(k, 1),
  INCRBY: (k, n) => { const v = Number(store.get(k) ?? 0) + Number(n); store.set(k, v); return v },
  EXPIRE: () => 1,
}
const run = ([name, ...args]) => {
  const command = COMMANDS[String(name).toUpperCase()]
  if (!command) throw new Error(`Redis command not faked: ${name}`)
  return { result: command(...args) }
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
globalThis.fetch = async (url, init) => {
  const { hostname, pathname } = new URL(url)
  if (hostname === 'redis.test') {
    if (isRedisDown) return json({ error: 'down' }, 500)
    const body = JSON.parse(init.body)
    return json(Array.isArray(body[0]) ? body.map(run) : run(body))
  }
  calls.push(pathname)
  const { body, status, credits } = fr24[pathname.replace('/api', '')]
  return json(body, status, credits == null ? {} : { 'x-fr24-credits-consumed': String(credits) })
}

const { default: handler } = await import('../api/flight-lookup.js')
const lookup = async (flight, ip = '1.1.1.1') => {
  calls.length = 0
  const res = { status(code) { this.code = code; return this }, json(body) { this.body = body; return this } }
  await handler({ query: { flight }, headers: { 'x-forwarded-for': ip } }, res)
  return res
}
const spent = () => [...store].filter(([k]) => k.startsWith('credits:')).reduce((sum, [, v]) => sum + Number(v), 0)
const flying = { fr24_id: 'b', flight_ended: false }
const landed = {
  fr24_id: 'a', flight: 'LP100', callsign: 'LPX100', type: 'B77W', reg: 'X-TEST', orig_icao: 'AAAA', dest_icao: 'BBBB', dest_icao_actual: 'BBBB',
  datetime_takeoff: '2027-01-15T09:00:00Z', datetime_landed: '2027-01-15T11:00:00Z', flight_ended: true,
}
const track = [0, 60, 120].map((min, i) => ({ timestamp: `2027-01-15T${String(9 + min / 60).padStart(2, '0')}:00:00Z`, lat: 45 + i, lon: 5 * i, alt: 1000 }))
const normal = {
  '/flight-summary/light': { body: { data: [flying, landed] }, credits: 3 },
  '/flight-tracks': { body: [{ fr24_id: 'a', tracks: track }], credits: 40 },
}

let failures = 0
const check = async (name, fn) => {
  store.clear()
  fr24 = structuredClone(normal)
  isRedisDown = false
  try {
    await fn()
    console.log(`  ok    ${name}`)
  } catch (err) {
    failures++
    console.error(`  FAIL  ${name}: ${err.message}`)
  }
}

console.log('Flight lookup')
await check('returns the path of the last completed flight', async () => {
  const { code, body } = await lookup('lp 100')
  assert.equal(code, 200)
  assert.equal(body.data.summary.flight, 'LP100')
  assert.equal(body.data.typicalDepartureTimeUtc, '09:00')
  assert.equal(body.data.totalDurationMs, 2 * 3_600_000)
  assert.deepEqual(body.data.path[0], { lat: 45, lon: 0, offsetMs: 0 })
  assert.equal(body.data.path.at(-1).offsetMs, 2 * 3_600_000)
})
await check('counts what FR24 says it charged', async () => {
  await lookup('LP100')
  assert.equal(spent(), 43)
})
await check('a repeated lookup comes from the cache and costs nothing', async () => {
  await lookup('LP100')
  const { body } = await lookup('LP100')
  assert.equal(body.cached, true)
  assert.equal(calls.length, 0)
  assert.equal(spent(), 43)
})
await check('an unknown flight costs one credit and is remembered', async () => {
  fr24['/flight-summary/light'] = { body: { data: [] }, credits: 1 }
  assert.equal((await lookup('LP999')).body.data, null)
  assert.equal((await lookup('LP999')).body.cached, true)
  assert.equal(spent(), 1)
})
await check('lookups stop at the daily limit, cached flights keep working', async () => {
  await lookup('LP100')
  await lookup('LP101')
  const over = await lookup('LP102')
  assert.equal(over.code, 429)
  assert.equal(calls.length, 0)
  assert.equal(spent(), 86)
  assert.equal((await lookup('LP100')).code, 200)
})
await check('simultaneous lookups can\'t overshoot the limit', async () => {
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => lookup(`LP20${i}`)))
  assert.equal(results.filter(r => r.code === 200).length, 2)
  assert.ok(spent() <= 100, `${spent()} credits`)
})
await check('an FR24 error is passed on, not cached, and not counted', async () => {
  fr24['/flight-tracks'] = { body: {}, status: 500 }
  assert.equal((await lookup('LP100')).code, 500)
  assert.equal(spent(), 3)
  fr24 = structuredClone(normal)
  assert.equal((await lookup('LP100')).code, 200)
})
await check('without the credit header the published prices are used', async () => {
  for (const reply of Object.values(fr24)) delete reply.credits
  await lookup('LP100')
  assert.equal(spent(), 44)
})
await check('the per-visitor limit still applies', async () => {
  fr24['/flight-summary/light'] = { body: { data: [] }, credits: 1 }
  let last
  for (let i = 0; i < 21; i++) last = await lookup(`LP${300 + i}`)
  assert.equal(last.code, 429)
  assert.equal((await lookup('LP400', '2.2.2.2')).code, 200)
})
await check('and so does the one for the whole day', async () => {
  fr24['/flight-summary/light'] = { body: { data: [] }, credits: 1 }
  await lookup('LP300')
  const day = [...store.keys()].find(k => /^rl:ip:1\.1\.1\.1:\d{4}-/.test(k))
  store.set(day, 59)
  assert.equal((await lookup('LP301')).code, 200)
  assert.equal((await lookup('LP302')).code, 429)
  assert.equal(calls.length, 0)
  assert.equal((await lookup('LP301')).body.cached, true)
  assert.equal((await lookup('LP302', '2.2.2.2')).code, 200)
})
await check('without Redis nothing new is looked up', async () => {
  isRedisDown = true
  assert.equal((await lookup('LP100')).code, 429)
  assert.equal(calls.length, 0)
})
await check('malformed flight numbers never reach FR24', async () => {
  assert.equal((await lookup('hello')).code, 400)
  assert.equal(calls.length, 0)
})

console.log(failures === 0 ? '\nAll flight lookup checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
