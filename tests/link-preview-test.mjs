/**
 * Link previews: who gets them, and what the title of a flight link says. Run with:
 *   node tests/link-preview-test.mjs
 *
 * Redis is faked, so this needs no network and spends no credits.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

process.env.KV_REST_API_URL = 'https://redis.test'
process.env.KV_REST_API_TOKEN = 'test'

const saved = {
  'track2:AF80': { summary: { orig_icao: 'LFPG', dest_icao: 'KSFO' } },
  'track2:BA1': { notFound: true },
}
const reply = ([, key]) => ({ result: saved[key] ? JSON.stringify(saved[key]) : null })
globalThis.fetch = async (url, init) => {
  assert.equal(new URL(url).hostname, 'redis.test', 'a preview must not call anything but Redis')
  const body = JSON.parse(init.body)
  return new Response(JSON.stringify(Array.isArray(body[0]) ? body.map(reply) : reply(body)), { headers: { 'Content-Type': 'application/json' } })
}

const { default: handler } = await import('../api/link-preview.js')
async function open(path, host = 'lightpath.cc') {
  const [flight, date, time] = path.split('/')
  const out = { headers: {} }
  const res = {
    setHeader(name, value) { out.headers[name] = value },
    status(code) { out.status = code; return res },
    send(body) { out.body = body; return res },
  }
  await handler({ headers: { host }, query: { flight, date: date ?? '', time: time ?? '' } }, res)
  out.title = /<title>(.*)<\/title>/.exec(out.body)[1]
  out.og = /property="og:title" content="([^"]*)"/.exec(out.body)[1]
  out.image = /property="og:image" content="([^"]*)"/.exec(out.body)[1]
  out.url = /property="og:url" content="([^"]*)"/.exec(out.body)[1]
  return out
}

let count = 0
const check = async (name, fn) => { await fn(); count += 1; console.log(`ok   ${name}`) }

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const home = /property="og:title" content="([^"]*)"/.exec(page)[1]

await check('a route: the cities and the date', async () => {
  const { title, og, url, status, headers } = await open('LHR-HND/2027-01-15/1100Z')
  assert.equal(og, 'London to Tokyo, 15 January 2027')
  assert.equal(title, 'London to Tokyo, 15 January 2027 | Lightpath')
  assert.equal(url, 'https://lightpath.cc/flight/LHR-HND/2027-01-15/1100Z')
  assert.equal(status, 200)
  assert.match(headers['Cache-Control'], /no-store/)
})
await check('the date is the one at the departure airport', async () => {
  assert.equal((await open('SYD-SCL/2027-07-24/2230Z')).og, 'Sydney to Santiago, 25 July 2027')
  assert.equal((await open('LAX-JFK/2027-01-16/0500Z')).og, 'Los Angeles to New York, 15 January 2027')
})
await check('links from before v1.0.6 keep the date as written', async () => {
  assert.equal((await open('LAX-JFK/2026-05-01/0500')).og, 'Los Angeles to New York, 1 May 2026')
})
await check('a flight number looked up before: its cities', async () => {
  assert.equal((await open('AF80/2027-01-15/1300')).og, 'Paris to San Francisco, 15 January 2027')
  assert.equal((await open('AF80')).og, 'Paris to San Francisco')
})
await check('a flight number not looked up yet, or not found', async () => {
  assert.equal((await open('LH400/2027-01-15/1300')).og, 'Flight LH400, 15 January 2027')
  assert.equal((await open('BA1/2027-01-15/1300')).og, 'Flight BA1, 15 January 2027')
})
await check('an old link, from before the airport got another code', async () => {
  assert.equal((await open('PBI-JFK/2026-05-01/1500Z')).og, 'West Palm Beach to New York, 1 May 2026')
})
await check('two airports of one city: their names', async () => {
  assert.match((await open('LHR-LGW/2027-01-15/1100Z')).og, /^London Heathrow Airport to London Gatwick Airport, /)
})
await check('small words in city names', async () => {
  assert.match((await open('GIG-LIS/2027-01-15/1100Z')).og, /^Rio de Janeiro to Lisbon, /)
})
await check('a link the app can’t open, or something else: the homepage’s own title', async () => {
  for (const path of ['LHR-QQQ/2027-01-15/1100Z', 'LHR-HND', 'LHR-HND/2027-13-45/1100Z', '<script>', '"><b>/x/y']) {
    const { body, og } = await open(path)
    assert.equal(og, home, path)
    assert.equal(body, page)
  }
})
await check('every title and address in index.html is replaced, and nothing else', async () => {
  const { body } = await open('LHR-HND/2027-01-15/1100Z')
  assert.equal(body.split('London to Tokyo, 15 January 2027').length - 1, 4)
  assert.equal(body.split('/flight/LHR-HND/2027-01-15/1100Z"').length - 1, 2)
  assert.equal(body.split('\n').length, page.split('\n').length)
})
await check('on the test site the picture and the address are the test site’s', async () => {
  const test = await open('LHR-HND/2027-01-15/1100Z', 'lightpath-test.vercel.app')
  assert.equal(test.image, 'https://lightpath-test.vercel.app/link-preview.jpg')
  assert.equal(test.url, 'https://lightpath-test.vercel.app/flight/LHR-HND/2027-01-15/1100Z')
  for (const host of ['lightpath.cc', 'example.com', 'x.vercel.app.example.com', '"><script>', undefined]) {
    assert.equal((await open('LHR-HND/2027-01-15/1100Z', host)).image, 'https://lightpath.cc/link-preview.jpg')
  }
})
await check('the preview image exists, and is small enough for WhatsApp', async () => {
  const image = /property="og:image" content="https:\/\/lightpath\.cc(\/[^"]*)"/.exec(page)[1]
  assert.ok(readFileSync(new URL(`../public${image}`, import.meta.url)).length < 300_000)
})

const { has: [{ value }] } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url))).rewrites[0]
const isPreview = (agent) => new RegExp(`^${value}$`).test(agent)
await check('messaging apps and social networks get the preview', () => {
  for (const agent of [
    'WhatsApp/2.26.1.76 A',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0', // iMessage
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'TelegramBot (like TwitterBot)',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    'Mozilla/5.0 (compatible; redditbot/1.0; +http://www.reddit.com/feedback)',
    'Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)',
  ]) assert.ok(isPreview(agent), agent)
})
await check('people get the app, also inside other apps, and so does Google', () => {
  for (const agent of [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 400.0.0.30.109',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/500.0]',
    'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 WhatsApp/2.26',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [Pinterest/iOS]',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  ]) assert.ok(!isPreview(agent), agent)
})

console.log(`All ${count} checks passed`)
