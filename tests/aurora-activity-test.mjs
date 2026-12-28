// Which activity a flight gets: measured, estimated, forecast or a typical night.  node tests/aurora-activity-test.mjs
import { loadAuroraActivity, kpAt } from '../src/services/aurora.js'

const HOUR = 3600e3, START = Math.floor(Date.now() / (3 * HOUR)) * 3 * HOUR
const answer = (rows) => { globalThis.fetch = async () => ({ ok: true, json: async () => ({ series: rows }) }) }
const row = (n, kp, kind, source = 'NOAA') => ({ time: START + n * 3 * HOUR, kp, kind, source })
let failed = 0
const check = (name, got, wanted) => { const ok = got === wanted; if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${got}${ok ? '' : ` (wanted ${wanted})`}`) }

const measured = [-4, -3, -2, -1].map(n => row(n, 5 + n, 'measured', 'GFZ Potsdam'))
answer(measured)
check('a past flight', (await loadAuroraActivity(START - 9 * HOUR, START - 1)).label, 'Aurora: measured, Kp 2–4 (GFZ Potsdam)')
answer([...measured, row(0, 1.33, 'estimated')])
check('now', (await loadAuroraActivity(Date.now(), Date.now())).label, 'Aurora: activity now, Kp 1 (NOAA)')
answer([row(0, 1.33, 'estimated'), row(1, 3.67, 'forecast'), row(2, 6, 'forecast')])
check('a flight leaving soon', (await loadAuroraActivity(START + 2 * HOUR, START + 8 * HOUR)).label, 'Aurora: forecast, Kp 1–6 (NOAA)')
check('a flight that outlasts the forecast', (await loadAuroraActivity(START + 2 * HOUR, START + 10 * HOUR)).kind, 'typical')
globalThis.fetch = async () => { throw new Error('should not be asked') }
check('a flight next year', (await loadAuroraActivity(Date.parse('2099-01-15T03:30Z'), Date.parse('2099-01-15T15:00Z'))).label, 'Aurora: typical January night, not a forecast')
check('no connection', (await loadAuroraActivity(START, START)).kind, 'typical')

const series = [row(0, 2, 'forecast'), row(1, 4, 'forecast')]
check('before the first middle', kpAt(series, START), 2)
check('between two middles', kpAt(series, START + 3 * HOUR), 3)
check('after the last middle', kpAt(series, START + 6 * HOUR), 4)
console.log(failed ? `${failed} failed` : 'All passed'); process.exit(failed ? 1 : 0)
