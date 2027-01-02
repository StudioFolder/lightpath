import { memo, useState } from 'react'
import { clockAt, formatMinutes } from '../utils/times'
import { SUNSET_ANGLE } from '../utils/solarUtils'
import './PathTip.css'

// The tip that goes along a path that has been flown: when it was there, and the key to what is drawn there,
// the path, the moon's line and the aurora's strokes. In an eclipse the sun is there too, as it is seen from the
// window, and the moon moves over it as the pointer goes along the path. App.jsx moves it; see pathExplorer.js and pathReading.js.

const LAST_SUN = 90 - SUNSET_ANGLE      // how high the sun is as it disappears: below level, as the horizon is
const degrees = (value) => `${Math.abs(Math.round(value))}°`

/** A title and a figure for each of the three. */
function describeLight({ sunHeight: height, isEvening, ring }, eclipse) {
  if (ring) return ring === 'sunset' ? ['Sunset', 'daylight ends'] : ['Sunrise', 'daylight begins']
  const title = eclipse?.isTotal ? 'Dark as dusk' : height >= 6 ? 'Daylight' : height >= LAST_SUN ? 'Low sun'
    : height >= -6 ? (isEvening ? 'Dusk' : 'Dawn')
    : height >= -12 ? (isEvening ? 'Late dusk' : 'First light')
    : height >= -18 ? 'Nearly dark' : 'Night'
  return [title, height >= LAST_SUN && height < 0.5 ? 'sun on the horizon' : height > 0 ? `sun ${degrees(height)} high` : `sun ${degrees(height)} below horizon`]
}
const describeEclipse = ({ covered, isTotal, kind, lasts, moon: { x, y, size } }) => isTotal ? ['Totality', `for ${Math.max(1, Math.round(lasts))} min`]
  : [kind === 'annular' && Math.hypot(x, y) < 1 - size ? 'Ring of the sun' : 'Partial eclipse', `${Math.min(99, Math.round(covered * 100))}% covered`]
const describeMoon = ({ side, height }) => [`Moon on the ${side}`, `${degrees(height)} ${height < -0.5 ? 'below horizon' : 'high'}`]
const describeAurora = ({ chance, side }) => [side === 'left' || side === 'right' ? `Aurora on the ${side}` : `Aurora ${side}`, `${Math.round(chance * 100)}% chance`]

/**
 * @param {object | null} reading - from readPath. Once it is gone the tip stays as it was, while it fades out
 * @param {boolean} isPaper
 */
export default memo(function PathTip({ ref, reading, isPaper }) {
  const [last, setLast] = useState(reading)
  if (reading && reading !== last) setLast(reading)
  const shown = reading ?? last
  const colours = shown && (isPaper ? shown.light.inks : shown.light.colours)

  return (
    <div ref={ref} className={`path-tip ${reading ? 'visible' : ''}`}>
      {shown && (
        <div className="path-tip-glass">
          <dl>
            <div><dt>Flight time</dt><dd>{formatMinutes(shown.minutes)}</dd></div>
            <div><dt>Local time</dt><dd>{clockAt(shown.place, shown.at).time}</dd></div>
            <div><dt>Distance</dt><dd>{Math.round(shown.km).toLocaleString()} km</dd></div>
          </dl>
          <Row said={describeLight(shown.light, shown.eclipse)}>
            <i className={`key-path ${shown.light.ring ? 'ring' : ''}`} style={{ '--glow': colours[2], '--black': shown.eclipse ? shown.eclipse.isTotal ? 1 : 0.58 * shown.eclipse.covered : 0, backgroundImage: `linear-gradient(90deg, ${colours.join(', ')})` }} />
          </Row>
          <Row said={shown.eclipse && describeEclipse(shown.eclipse)} className="eclipse">
            <Sun eclipse={shown.eclipse} />
          </Row>
          <Row said={shown.moon && describeMoon(shown.moon)}>
            <i className="key-moon" style={{ '--light': 0.35 + 0.65 * (shown.moon?.light ?? 0), opacity: 0.4 + 0.6 * (shown.moon?.viewability ?? 0) }} />
          </Row>
          <Row said={shown.aurora && describeAurora(shown.aurora)}>
            <i className="key-aurora" style={{ '--chance': shown.aurora?.chance ?? 0 }} />
          </Row>
        </div>
      )}
    </div>
  )
})

/** The sun in an eclipse, with the moon where it is. In totality it has its corona. */
function Sun({ eclipse }) {
  const { x, y, size } = eclipse?.moon ?? { x: 0, y: 9, size: 1 }, R = 10
  return (
    <svg className={`key-sun ${eclipse?.isTotal ? 'total' : ''}`} viewBox="-20 -20 40 40">
      <defs>
        <clipPath id="key-sun-disc"><circle r={R} /></clipPath>
        <radialGradient id="key-sun-corona">
          <stop offset="50%" stopColor="#fff" stopOpacity="0.95" />
          <stop offset="60%" stopColor="#eaf0ff" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#dbe6ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="corona" r="20" fill="url(#key-sun-corona)" />
      <circle className="sun" r={R} />
      <circle className="moon" r={R * size} cx={R * x} cy={-R * y} clipPath="url(#key-sun-disc)" />
    </svg>
  )
}

/** One of the things that are drawn. It folds away where there is none of it. */
function Row({ said, className = '', children }) {
  const [last, setLast] = useState(said)
  if (said && said.join() !== last?.join()) setLast(said)
  const [title, figure] = said ?? last ?? []
  return (
    <div className={`path-tip-row ${className} ${said ? 'open' : ''}`} aria-hidden={!said}>
      <div>
        <p>
          <span className="key" aria-hidden="true">{children}</span>
          <b>{title}</b>
          <em>{figure}</em>
        </p>
      </div>
    </div>
  )
}
