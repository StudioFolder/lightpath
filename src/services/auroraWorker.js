import { loadAuroraTables, kpAt } from './aurora.js'
import { seeAlong } from '../utils/auroraUtils.js'

// Works out the chance of an aurora along a flight, away from the page: it can take a few tenths of
// a second, and the globe would stand still meanwhile. See auroraAlong.js.
self.onmessage = async ({ data: { id, points, times, series } }) => {
  try {
    await loadAuroraTables()
    self.postMessage({ id, samples: seeAlong(points, times, series && (ms => kpAt(series, ms))) })
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
