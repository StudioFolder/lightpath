// Sea ice: which maps a date gets, and whether the files are whole.
// Run: node tests/ice-test.mjs
import fs from 'node:fs'
import zlib from 'node:zlib'
import { mapsAround } from '../src/utils/ice.js'

let failed = 0
const check = (name, isRight, got = '') => {
  if (!isRight) failed++
  console.log(`${isRight ? 'ok  ' : 'FAIL'} ${name}${isRight ? '' : `: ${got}`}`)
}
const at = (date) => mapsAround(Date.parse(`${date}T12:00:00Z`))
const is = (date, first, second, mix) => {
  const m = at(date)
  check(date, m.first === first && m.second === second && Math.abs(m.mix - mix) < 1e-9, JSON.stringify(m))
}

is('2027-01-03', 0, 1, 0)
is('2027-01-05', 0, 1, 0.4)
is('2027-01-01', 72, 0, 0.6)          // between the last map of the year and the first
is('2027-12-31', 72, 0, 0.4)
is('2027-09-15', 51, 52, 0)
is('2028-09-15', 51, 52, 0)           // a leap year
check('29 February is like 1 March', at('2028-02-29').day === at('2027-03-01').day && at('2028-03-01').day === at('2027-03-01').day)

const NORTH = 304 * 448, SOUTH = 316 * 332
const maps = Array.from({ length: 73 }, (_, i) => zlib.gunzipSync(fs.readFileSync(new URL(`../public/sea-ice/${String(i + 1).padStart(2, '0')}.bin`, import.meta.url))))
check('73 whole files', maps.every((map) => map.length === NORTH + SOUTH))
check('all from 0 to 100%', maps.every((map) => map.every((value) => value <= 100)))
const cells = (map, from, to) => map.subarray(from, to).reduce((sum, value) => sum + (value >= 15), 0)
const north = maps.map((map) => cells(map, 0, NORTH)), south = maps.map((map) => cells(map, NORTH))
const dateOf = (values, pick) => values.indexOf(pick(...values)) * 5 + 3      // day of the year
check('least ice in the Arctic in September', dateOf(north, Math.min) > 244 && dateOf(north, Math.min) < 274, dateOf(north, Math.min))
check('least ice in Antarctica in February', dateOf(south, Math.min) > 31 && dateOf(south, Math.min) < 60, dateOf(south, Math.min))

console.log(failed ? `\n${failed} failed` : '\nAll sea ice checks passed')
process.exit(failed ? 1 : 0)
