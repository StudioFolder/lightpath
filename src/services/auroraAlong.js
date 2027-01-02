const waiting = new Map()
let worker = null, lastId = 0

function startWorker() {
  worker = new Worker(new URL('./auroraWorker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, samples, error } }) => {
    const { resolve, reject } = waiting.get(id)
    waiting.delete(id)
    if (samples) resolve(samples)
    else reject(new Error(error))
  }
  worker.onerror = () => {
    waiting.forEach(({ reject }) => reject(new Error('The aurora worker stopped')))
    waiting.clear()
    worker = null
  }
}

/**
 * What can be seen of the aurora along a flight (see seeAlong in auroraUtils.js), without holding up the page.
 *
 * @param {{ points: number[][], times: number[] }} path - from pathOf in flightScene.js
 * @param {Array | null} series - activity from loadAuroraActivity, null for a typical night
 * @returns {Promise<Array>}
 */
export function seeAuroraAlong({ points, times }, series = null) {
  return new Promise((resolve, reject) => {
    if (!worker) startWorker()
    waiting.set(++lastId, { resolve, reject })
    worker.postMessage({ id: lastId, points, times, series })
  })
}
