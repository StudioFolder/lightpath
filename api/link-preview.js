// The preview of a flight link in WhatsApp, iMessage, Slack, Reddit and so on: the title says
// where the flight goes and when. These services read only the page's HTML, without running the
// app, so vercel.json sends them here. Everyone else gets the app straight away.
import { readFile } from 'node:fs/promises'
import tzlookup from 'tz-lookup'
import { parseUrlDeparture } from '../src/utils/flightUrl.js'
import { cacheGet, normaliseFlight, normaliseRoute, trackKey } from './_fr24.js'

const SITE = 'https://lightpath.cc'

// On the test site the picture has to come from there: the new one isn't on lightpath.cc yet
const siteOf = (host) => (/^[a-z0-9-]+\.vercel\.app$/.test(host ?? '') ? `https://${host}` : SITE)

// Read once, then kept while the function stays warm. vercel.json lists both files, so that they
// are published together with the function.
const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
let files = null
async function loadFiles() {
  const [page, airports] = await Promise.all([read('../index.html'), read('../public/airports.json')])
  const byCode = new Map()
  for (const airport of JSON.parse(airports)) {
    byCode.set(airport.iata, airport)
    for (const code of [airport.icao, ...(airport.former ?? [])]) if (code) byCode.set(code, airport)
  }
  return { page, byCode }
}

const escapeHtml = (text) => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)

// "Rio De Janeiro" in the airport list
const cityOf = ({ municipality }) => municipality.replace(/ (De|Da|Do|Dos|Das|Del) /g, s => s.toLowerCase())

function timezoneOf({ lat, lon }) {
  try {
    return tzlookup(lat, lon)
  } catch {
    return 'UTC'
  }
}

function formatDate(departure, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(departure)
}

// "London to Tokyo, 15 January 2027", or null when the link isn't one the app can open
async function titleOf({ flight: segment, date, time }, byCode) {
  const route = normaliseRoute(segment)
  const number = route ? null : normaliseFlight(segment)
  if (!route && !number) return null

  // The day at the departure airport, as the app shows it. Route links made before v1.0.6 have no
  // Z and don't say which timezone they are in, so their date stays as it is written.
  const departure = parseUrlDeparture(date, time, { assumeUtc: true })
  const isWrittenDate = route && !/Z$/i.test(time ?? '')

  let from, to
  if (route) {
    if (!departure) return null
    ;[from, to] = route.split('-').map(code => byCode.get(code))
    if (!from || !to) return null
  } else {
    // Only what is saved from an earlier lookup: a preview never spends FR24 credits
    const { orig_icao, dest_icao, dest_icao_actual } = (await cacheGet(trackKey(number)))?.summary ?? {}
    from = byCode.get(orig_icao)
    to = byCode.get(dest_icao_actual ?? dest_icao)
  }

  let where = `Flight ${number}`
  if (from && to) {
    const cities = [cityOf(from), cityOf(to)]
    where = (cities[0] === cities[1] ? [from.name, to.name] : cities).join(' to ')
  }
  if (!departure) return where
  return `${where}, ${formatDate(departure, isWrittenDate || !from ? 'UTC' : timezoneOf(from))}`
}

// Puts a title and an address in the page's head, in place of the homepage's
function withFlight(page, title, site, path) {
  const safe = escapeHtml(title)
  return page
    .replaceAll(`content="${SITE}/`, `content="${site}/`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${safe} | Lightpath</title>`)
    .replace(/(<meta (?:name="title"|property="(?:og|twitter):title") content=")[^"]*/g, (_, start) => start + safe)
    .replace(/(<meta property="(?:og|twitter):url" content=")[^"]*/g, (_, start) => start + escapeHtml(`${site}${path}`))
}

export default async function handler(req, res) {
  files ??= loadFiles().catch((error) => { files = null; throw error })
  const { page, byCode } = await files

  const { flight, date, time } = req.query ?? {}
  const title = await titleOf({ flight, date, time }, byCode)
  const path = `/flight/${[flight, date, time].filter(Boolean).map(encodeURIComponent).join('/')}`

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  // Never kept by Vercel's cache: people opening the same address must get the app
  res.setHeader('Cache-Control', 'private, no-store')
  res.status(200).send(title ? withFlight(page, title, siteOf(req.headers?.host), path) : page)
}
