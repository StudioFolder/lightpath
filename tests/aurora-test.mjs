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
const winter = A.fluxFields(354, false)
check('energy flux', Math.max(...ref.flux.map(([k, m, t, v]) => Math.abs(winter[k][(m - 45) * 48 + t * 2] - v))), 0.05, 'erg cm⁻² s⁻¹')

const fly = (from, to, dep, kp = null) => A.computeFlight({ from, to, depMs: Date.parse(dep), kp }).chance
const SFO = [37.62, -122.38], LHR = [51.47, -0.45]
const byKp = [0, 1, 2, 3, 5].map(k => fly(SFO, LHR, '2027-01-15T03:30Z', k))
const expect = (name, ok) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`) }
expect('more activity never lowers the chance (SFO–LHR)', byKp.every((v, i) => i === 0 || v >= byKp[i - 1]))
expect('no aurora on a tropical flight (MAD–GRU)', fly([40.47, -3.56], [-23.43, -46.47], '2027-01-15T23:00Z') < 0.001)
expect('no aurora in daylight (OSL–TOS at noon in June)', fly([60.2, 11.1], [69.68, 18.92], '2027-06-15T11:00Z') === 0)
console.log(failed ? `${failed} failed` : 'All passed'); process.exit(failed ? 1 : 0)
