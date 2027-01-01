import { formatMinutes } from '../utils/times'

/** For how long the moon can be seen from the window, below the moon as it is that day. Nothing if it can't. */
export default function MoonStat({ data, isBWMode }) {
  if (!data) return null

  const { windowVisibleMs, illumination, phase, phaseName } = data

  const minutes = Math.round(windowVisibleMs / 60_000)
  if (minutes === 0) return null

  // SVG moon glyph parameters
  const radius = 8
  const centerX = radius
  const centerY = radius
  const svgSize = radius * 2

  // Compute terminator ellipse horizontal semi-axis
  const terminatorSemiAxis = radius * Math.abs(1 - 2 * illumination)

  // Determine if waxing (phase < 0.5) or waning (phase >= 0.5)
  const isWaxing = phase < 0.5

  // Build the two-arc path for the moon glyph
  // The terminator bulges right for waxing, left for waning
  const litArcPath = illumination < 0.5
    ? // Less than half illuminated - lit portion is a crescent
      `M ${centerX},${centerY - radius}
       A ${radius},${radius} 0 0 ${isWaxing ? 1 : 0} ${centerX},${centerY + radius}
       A ${terminatorSemiAxis},${radius} 0 0 ${isWaxing ? 0 : 1} ${centerX},${centerY - radius}
       Z`
    : // More than half illuminated - lit portion is gibbous or full
      `M ${centerX},${centerY - radius}
       A ${radius},${radius} 0 0 ${isWaxing ? 1 : 0} ${centerX},${centerY + radius}
       A ${terminatorSemiAxis},${radius} 0 0 ${isWaxing ? 1 : 0} ${centerX},${centerY - radius}
       Z`

  // Colours. In paper mode a black disc, white where it is lit
  const litFill = isBWMode ? '#ffffff' : '#d9dde4'
  const unlitFill = isBWMode ? '#0a0a0a' : 'transparent'
  const outline = isBWMode ? '#0a0a0a' : 'silver'

  return (
    <div className="playback-figure moon">
      <dt>
        <svg width={svgSize} height={svgSize} viewBox={`0 0 ${svgSize} ${svgSize}`}>
          <title>{phaseName}</title>
          {/* Unlit circle (background) */}
          <circle
            cx={centerX}
            cy={centerY}
            r={radius}
            fill={unlitFill}
            stroke={outline}
            strokeWidth={isBWMode ? 1 : 0.5}
          />
          {/* Lit portion */}
          <path
            d={litArcPath}
            fill={litFill}
          />
        </svg>
      </dt>
      <dd>{formatMinutes(minutes)}</dd>
    </div>
  )
}
