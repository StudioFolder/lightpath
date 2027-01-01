import { memo, useState } from 'react'
import MoonStat from './MoonStat'
import PathSlider from './PathSlider'
import { clockAt, formatMinutes } from '../utils/times'
import './PlaybackPanel.css'

/**
 * The panel at the bottom while a flight is on the globe. From top to bottom: the figures of the whole
 * flight, which open and close; the clocks of the two airports with, between them, how far the plane
 * is; the slider; Play.
 *
 * @param {object | null} flight - flightResults in App.jsx, null when there is none
 * @param {number} progress - 0 at take-off, 1 at landing, as a share of the time
 * @param {boolean} isPlaying
 * @param {boolean} isSearchOpen - the search panel needs the room
 * @param {boolean} isPathExplored - so does the tip along the path
 * @param {boolean} isBWMode
 * @param {(progress: number) => void} onProgressChange
 * @param {(isHeld: boolean) => void} onHold - whether the slider is being held
 * @param {() => void} onTogglePlayback
 */
export default function PlaybackPanel({ flight, ...rest }) {
  return (
    <section className={`playback-panel ${flight ? 'visible' : ''}`} aria-label="Flight playback" inert={!flight}>
      <Contents flight={flight} {...rest} />
    </section>
  )
}

// Once the flight is gone they stay as they were, while the panel fades out
const Contents = memo(function Contents({ flight, progress, isPlaying, isSearchOpen, isPathExplored, isBWMode, onProgressChange, onHold, onTogglePlayback }) {
  const [isPointedAt, setIsPointedAt] = useState(false)
  const [chosen, setChosen] = useState(null)      // figures opened or closed by hand
  if (!flight) return null

  const { route, number } = flight
  const now = new Date(route.leaves + progress * route.lasts)
  const km = `${Math.round(flight.distance * route.placeAt(progress)).toLocaleString()} km`      // the distance follows the path, not the time
  const elapsed = formatMinutes(progress * flight.minutes)

  // The figures are there before take-off and after landing; in between, when asked for. A choice made
  // by hand holds until the flight gets to the other of the two
  const isAtRest = !isPlaying && (progress === 0 || progress >= 1)
  const isOpen = isPointedAt || (!isSearchOpen && !isPathExplored && (chosen?.isAtRest === isAtRest ? chosen.isOpen : isAtRest))

  return (
    <>
      <div
        className="playback-info"
        onPointerEnter={(e) => { if (e.pointerType !== 'touch') setIsPointedAt(true) }}
        onPointerLeave={() => setIsPointedAt(false)}
        onClick={() => { if (!isPointedAt) setChosen({ isOpen: !isOpen, isAtRest }) }}
      >
        <div className={`playback-figures ${isOpen ? 'open' : ''} ${isAtRest ? 'slow' : ''}`} aria-hidden={!isOpen}>
          <div>
            <dl>
              <Figure label="Distance" value={`${flight.distance.toLocaleString()} km`} />
              <Figure label="Duration" value={formatMinutes(flight.minutes)} />
              <MoonStat data={flight.moonData} isBWMode={isBWMode} />
              <Figure label="Daylight" value={formatMinutes(flight.daylight)} />
              <Figure label="Darkness" value={formatMinutes(flight.darkness)} />
            </dl>
          </div>
        </div>

        <div className="playback-now">
          <Clock airport={route.from} date={now} hasCode={!!number} />
          <button type="button" className="playback-flight" aria-expanded={isOpen}>
            <span className="playback-handle" />
            <span className="playback-name">
              {number ?? (
                <>
                  {route.from.code}
                  <img src={isBWMode ? '/plane-icon-bw.svg' : '/plane-icon.svg'} alt="to" />
                  {route.to.code}
                </>
              )}
            </span>
            <span className="playback-km">{km}</span>
            <span className="playback-elapsed">{elapsed}</span>
          </button>
          <Clock airport={route.to} date={now} hasCode={!!number} />
        </div>
      </div>

      <PathSlider progress={progress} text={`${elapsed}, ${km}`} onChange={onProgressChange} onHold={onHold} />

      <div className="playback-foot">
        <img src={isBWMode ? '/departure-icon-bw.svg' : '/departure-icon.svg'} alt="" />
        <button type="button" className="playback-play" onClick={onTogglePlayback}>{isPlaying ? 'Pause' : 'Play'}</button>
        <img src={isBWMode ? '/arrival-icon-bw.svg' : '/arrival-icon.svg'} alt="" />
      </div>
    </>
  )
}, (before, { flight }) => !flight)

function Figure({ label, value }) {
  return (
    <div className="playback-figure">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

/** Local time at an airport. With a flight number in the middle, the airport's code is here. */
function Clock({ airport, date, hasCode }) {
  const { time, day, zone } = clockAt(airport, date)
  return (
    <div className="playback-clock">
      <span className="playback-zone">{hasCode ? `${airport.code} (${zone})` : zone}</span>
      <span className="playback-time">{time}</span>
      <span className="playback-day">{day}</span>
    </div>
  )
}
