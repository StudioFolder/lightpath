import { useEffect, useRef } from 'react'
import { formatMinutes } from '../utils/times'
import { paintMoon } from '../utils/moonFace'

/** For how long the moon can be seen from the window, below the moon as it is that day. Nothing if it can't. */
export default function MoonStat({ data, isBWMode }) {
  const minutes = data ? Math.round(data.windowVisibleMs / 60_000) : 0
  if (minutes === 0) return null

  return (
    <div className="playback-figure moon">
      <dt>
        <div className="playback-moon" title={data.phaseName}>
          <Moon phase={data.phase} name={data.phaseName} isPaper={isBWMode} />
        </div>
      </dt>
      <dd>{formatMinutes(minutes)}</dd>
    </div>
  )
}

/** The moon of the globe, with its north up. */
function Moon({ phase, name, isPaper }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current
    canvas.width = canvas.height = Math.round(canvas.clientWidth * Math.max(2, window.devicePixelRatio))
    paintMoon(canvas, phase, isPaper).catch((error) => console.error(error))
  }, [phase, isPaper])
  return <canvas ref={ref} role="img" aria-label={name} />
}
