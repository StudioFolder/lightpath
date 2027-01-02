// Checks src/utils/auroraUtils.js against values computed with the reference libraries
// (AACGM-v2 for magnetic coordinates, OVATION Prime coefficients for strength).
// Usage: node tests/aurora-test.mjs
import fs from 'node:fs'
import * as A from '../src/utils/auroraUtils.js'

const read = f => JSON.parse(fs.readFileSync(new URL(f, import.meta.url)))
A.loadTables(read('../public/aurora-tables.json'))
const ref = read('./fixtures/aurora-reference.json')
const wrap = x => ((x + 180) % 360 + 360) % 360 - 180
let failed = 0
const check = (name, value, limit, unit) => { const ok = value <= limit; if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${value.toFixed(3)} ${unit} (limit ${limit})`) }

check('magnetic latitude', Math.max(...ref.mag.map(([la, lo, m]) => Math.abs(A.toMag(la, lo).mlat - m))), 0.05, '°')
check('magnetic longitude', Math.max(...ref.mag.map(([la, lo, m, n]) => Math.abs(wrap(A.toMag(la, lo).mlon - n)) * Math.cos(m * Math.PI / 180))), 0.05, '°')
check('magnetic local time', Math.max(...ref.mlt.map(([t, n, m]) => { const d = Math.abs(A.mltOf(n, A.sunMagLon(Date.parse(t))) - m); return 60 * Math.min(d, 24 - d) })), 2, 'min')
check('oval edges', Math.max(...ref.bound.flatMap(([k, t, a, b, c]) => { const o = A.ovalCoefficients(k); return [A.boundary(o.eq, t) - a, A.boundary(o.pole, t) - b, A.boundary(o.diff, t) - c].map(Math.abs) })), 0.001, '°')
const grid = A.magGrid(480, 241), places = [[0, 0], [7, 120], [45, 40], [51, 359], [-33, 151], [-78, 110], [87, 200], [-90, 90], [90, 270]]
check('the whole globe at once gives the same', Math.max(...places.flatMap(([la, lo]) => { const i = (Math.round((la + 90) / 0.75) * 480 + Math.round(lo / 0.75)) * 4, lat = Math.round((la + 90) / 0.75) * 0.75 - 90, lon = Math.round(lo / 0.75) * 0.75; return A.magVector(lat, lon).map((v, k) => Math.abs(v - grid[i + k])) })), 1e-6, '')
const winter = A.fluxFields(354, false)
check('energy flux', Math.max(...ref.flux.map(([k, m, t, v]) => Math.abs(winter[k][(m - 45) * 48 + t * 2] - v))), 0.05, 'erg cm⁻² s⁻¹')

const fly = (from, to, dep, kp = null) => A.computeFlight({ from, to, depMs: Date.parse(dep), kp }).chance
const SFO = [37.62, -122.38], LHR = [51.47, -0.45]
const byKp = [0, 1, 2, 3, 5].map(k => fly(SFO, LHR, '2027-01-15T03:30Z', k))
const expect = (name, ok) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`) }
expect('more activity never lowers the chance (SFO–LHR)', byKp.every((v, i) => i === 0 || v >= byKp[i - 1]))
// OVATION Prime's autumn fits have a false second ring near 50–55° magnetic latitude; it must not reach the chances
const rings = [15, 74, 166, 258, 349].flatMap(doy => A.fluxFields(doy, false).map(F => { let worst = 0
  for (let i = 0; i < 48; i++) { let peak = 0, j = 0; for (let m = 0; m < 46; m++) peak = Math.max(peak, F[m * 48 + i])
    while (F[j * 48 + i] < peak / 2) { worst = Math.max(worst, F[j * 48 + i] - F[(j + 1) * 48 + i]); j++ } } return worst }))
check('strength never rises again outside the oval', Math.max(...rings), 0.001, 'erg cm⁻² s⁻¹')
// Oslo–Tromsø flies straight towards the oval: once there is a chance of it, the aurora ahead must climb steadily
const climb = A.computeFlight({ from: [60.2, 11.1], to: [69.68, 18.92], depMs: Date.UTC(2027, 0, 15, 18), kp: null }).samples.filter(s => s.pole >= 0.05).map(s => s.poleAngle)
expect(`aurora climbs as the flight nears it (${climb[0].toFixed(0)}° to ${climb.at(-1).toFixed(0)}°)`, climb.every((v, i) => i === 0 || v >= climb[i - 1] - 0.01) && climb[0] > 3 && climb.at(-1) < 45)
// Who can see it, from one place through a night of January: the best moment at one level of activity, and the share of nights
const D = Math.PI / 180
const seenAt = ([lat, lon], kp) => {
  const noon = Date.UTC(2027, 0, 15, 12) - lon / 15 * 3600e3, times = Array.from({ length: 97 }, (_, i) => noon + i * 900e3)
  const place = [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)]
  return Math.max(...A.seeAlong(times.map(() => place), times, () => kp).map(s => s.any))
}
const nights = place => A.kpWeights(Date.UTC(2027, 0, 15), null).reduce((sum, w, kp) => sum + w * seenAt(place, kp), 0)
// The Finnish Meteorological Institute counts aurora on 75% of dark, clear nights at Kilpisjärvi, about 50% at Sodankylä,
// 25% around Oulu and one night a month in Helsinki
const [kilpisjarvi, sodankyla, oulu, helsinki] = [[69.05, 20.79], [67.37, 26.63], [65.01, 25.47], [60.17, 24.94]].map(nights)
expect(`nights with aurora fall off south of the oval as in Finland (${[kilpisjarvi, sodankyla, oulu, helsinki].map(v => (v * 100).toFixed(0)).join(', ')}%)`,
  kilpisjarvi > 0.45 && Math.abs(sodankyla - 0.5) < 0.15 && Math.abs(oulu - 0.25) < 0.15 && helsinki < 0.08)
const EDINBURGH = [55.95, -3.19]
expect('a storm shows far south of the oval, an ordinary night does not (Edinburgh at Kp 7 and Kp 3)', seenAt(EDINBURGH, 7) > 0.75 && seenAt(EDINBURGH, 3) < 0.02)
expect('no aurora on a tropical flight (MAD–GRU)', fly([40.47, -3.56], [-23.43, -46.47], '2027-01-15T23:00Z') < 0.001)
expect('no aurora in daylight (OSL–TOS at noon in June)', fly([60.2, 11.1], [69.68, 18.92], '2027-06-15T11:00Z') === 0)
console.log(failed ? `${failed} failed` : 'All passed'); process.exit(failed ? 1 : 0)
