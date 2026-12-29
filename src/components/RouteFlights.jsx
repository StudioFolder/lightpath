import { DateTime } from 'luxon'
import './RouteFlights.css'

const MESSAGES = {
  none: 'No direct flights found in the last 14 days. You can still follow the estimated route.',
  error: 'Real flights aren’t available right now. You can still follow the estimated route.',
}

const formatMinutes = (minutes) => `${Math.floor(Math.round(minutes) / 60)}h ${Math.round(minutes) % 60}m`

/**
 * The ways to fly between the two airports of the Route panel: the estimated route, then the
 * flights that flew it lately. The flights are asked for with a button, because every new list
 * costs FR24 credits.
 *
 * @param {number} estimatedMinutes
 * @param {'idle' | 'loading' | 'found' | 'none' | 'error'} status
 * @param {Array<{ flight: string, takeoff: string, durationMins: number }>} flights - takeoff in UTC
 * @param {object | null} picked - one of flights, or null for the estimated route
 * @param {(flight: object | null, time?: DateTime) => void} onPick - time is the take-off in the departure airport's own time
 */
export default function RouteFlights({ estimatedMinutes, status, flights, picked, onPick, onShow, timezone, getAirlineName, error }) {
  const pick = (e, ...args) => {
    onPick(...args)
    if (e.detail > 0) e.currentTarget.blur()  // after a click, the space bar goes back to playing the flight
  }

  const rows = flights
    .map(flight => ({ flight, time: DateTime.fromISO(flight.takeoff, { zone: timezone }) }))
    .sort((a, b) => a.time.toFormat('HHmm').localeCompare(b.time.toFormat('HHmm')))

  const message = error ?? MESSAGES[status]

  return (
    <div className="route-flights">
      <button type="button" className="route-option" aria-pressed={!picked} onClick={(e) => pick(e, null)}>
        <span className="route-option-name">
          Estimated route
          <small>The shortest line</small>
        </span>
        <span className="route-option-figure">about {formatMinutes(estimatedMinutes)}</span>
      </button>

      {status === 'found' && (
        <>
          <div className="route-flights-heading">
            <span>Flown in the last 14 days</span>
            <span>Take-off</span>
            <span>In the air</span>
          </div>
          <div className="route-flights-list">
            {rows.map(({ flight, time }) => (
              <button key={flight.flight} type="button" className="route-option" aria-pressed={picked?.flight === flight.flight} onClick={(e) => pick(e, flight, time)}>
                <span className="route-option-name">
                  <span className="route-option-number">{flight.flight}</span>
                  {getAirlineName(flight.flight)}
                </span>
                <span className="route-option-figure">{time.toFormat('HH:mm')}</span>
                <span className="route-option-figure">{formatMinutes(flight.durationMins)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {message && <p className="route-flights-message" role="status">{message}</p>}

      {(status === 'idle' || status === 'loading') && (
        <button type="button" className={`route-flights-show ${status === 'loading' ? 'loading' : ''}`} disabled={status === 'loading'} onClick={onShow}>
          {status === 'loading' ? 'Looking for flights' : 'Show real flights'}
        </button>
      )}
    </div>
  )
}
