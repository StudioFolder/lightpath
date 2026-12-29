import { loadTables } from '../utils/auroraUtils.js'

const HOUR_MS = 60 * 60 * 1000
const INTERVAL_MS = 3 * HOUR_MS          // each Kp value stands for three hours
const FORECAST_MS = 72 * HOUR_MS         // how far NOAA's forecast can reach

const LABELS = {
  measured: 'measured',
  estimated: 'activity now',
  forecast: 'forecast',
}

/** What a night at this time of year is like, when nothing is known about the night itself. */
export const typicalAurora = (ms) => ({
  kind: 'typical',
  series: null,
  label: `Aurora: typical ${new Date(ms).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })} night, not a forecast`,
})

let tables = null
/** The aurora tables (420 KB), fetched once however many times this is called. */
export function loadAuroraTables() {
  tables ??= fetch('/aurora-tables.json').then(res => res.json()).then(loadTables)
  tables.catch(() => { tables = null })      // try again next time
  return tables
}

/**
 * How active the aurora is between two moments: measured for the past, estimated for now, forecast for
 * the next three days. For later flights, or when any part of the period has no value, a typical night.
 *
 * @param {number} startMs
 * @param {number} endMs
 * @returns {Promise<{ kind: string, series: Array | null, label: string }>}
 */
export async function loadAuroraActivity(startMs, endMs) {
  if (endMs > Date.now() + FORECAST_MS) return typicalAurora(startMs)

  const day = (ms) => new Date(ms).toISOString().slice(0, 10)
  let series
  try {
    const res = await fetch(`/api/aurora?from=${day(startMs)}&to=${day(endMs)}`)
    if (!res.ok) return typicalAurora(startMs)
    series = (await res.json()).series
  } catch {
    return typicalAurora(startMs)
  }

  const during = series.filter(({ time }) => time + INTERVAL_MS > startMs && time <= endMs)
  const needed = Math.floor(endMs / INTERVAL_MS) - Math.floor(startMs / INTERVAL_MS) + 1
  if (during.length < needed) return typicalAurora(startMs)

  const kind = ['forecast', 'estimated'].find(k => during.some(row => row.kind === k)) ?? 'measured'
  const levels = during.map(row => Math.round(row.kp)), low = Math.min(...levels), high = Math.max(...levels)
  const { source } = during.find(row => row.kind === kind)
  return { kind, series, label: `Aurora: ${LABELS[kind]}, Kp ${low === high ? low : `${low}–${high}`} (${source})` }
}

/** Kp at one moment, moving gradually from the middle of each three hours to the middle of the next. */
export function kpAt(series, ms) {
  const middle = (row) => row.time + INTERVAL_MS / 2
  const next = series.findIndex(row => middle(row) > ms)
  if (next === 0) return series[0].kp
  if (next === -1) return series.at(-1).kp
  const a = series[next - 1], b = series[next]
  return a.kp + (b.kp - a.kp) * (ms - middle(a)) / (middle(b) - middle(a))
}
