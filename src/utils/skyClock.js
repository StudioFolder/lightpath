import { getSubsolarPoint } from './solarUtils.js'
import { dayOfYear } from './auroraUtils.js'

const DAY_MS = 86_400_000
const ease = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10) }

/**
 * The moment the globe is lit for. It can be now, a flight being played, a route being looked at,
 * or the opening flight. When that changes, the light moves to the new hour instead of jumping.
 */
export function createSkyClock() {
  let source = null, last = null
  let behindMs = 0, behindLatitude = 0, oldSeason = 0, since = Infinity, lasts = 1

  return {
    /**
     * @param {string} name - what the time belongs to; a new name starts the move
     * @param {number} ms - the moment wanted
     * @param {number} season - sets the time of year of the aurora, steady over a flight
     * @param {number} elapsed - ms since the last frame
     * @param {number} [moveMs] - how long the move takes, if one starts
     */
    at(name, ms, season, elapsed, moveMs = 1500) {
      if (name !== source) {
        if (last) {
          // The shortest way round the clock: never more than 12 hours
          behindMs = ((last.ms - ms) % DAY_MS + 1.5 * DAY_MS) % DAY_MS - DAY_MS / 2
          behindLatitude = last.latitude - getSubsolarPoint(new Date(ms)).latitude
          oldSeason = last.season
          since = 0
          lasts = moveMs
        }
        source = name
      }
      since += elapsed
      const left = 1 - ease(since / lasts)
      const shown = ms + behindMs * left
      const { longitude, latitude } = getSubsolarPoint(new Date(shown))

      // The aurora has another shape at another time of year: out, and in again
      const isNewSeason = left > 0 && Math.round(dayOfYear(oldSeason)) !== Math.round(dayOfYear(season))
      last = {
        ms: shown, longitude, latitude: latitude + behindLatitude * left,
        season: isNewSeason && left > 0.5 ? oldSeason : season,
        aurora: isNewSeason ? Math.abs(1 - 2 * left) : 1,
      }
      return last
    },
  }
}
