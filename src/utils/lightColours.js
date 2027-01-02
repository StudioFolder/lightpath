// The colours of a flight path, by the light at each point. Angles are the sun's distance from
// straight overhead, so 90° is the horizon. The bands meet the twilight lines on the globe:
//    90°  sun on the horizon
//  94.4°  sunset and sunrise as seen from a plane (SUNSET_ANGLE in solarUtils.js)
//    96°  end of civil twilight
//   102°  end of nautical twilight
//   108°  end of astronomical twilight, full night
//
// They follow the colours of the sky, but brighter: blue by day, paler as the sun gets low, gold at
// the horizon, then orange, rose, violet and the dark blue of the night. An evening turns more to
// violet, a morning more to pink. The day never goes through green, as blue does when it is mixed
// straight into yellow.

// [angle, red, green, blue]
const DAY = [[0, 0.20, 0.52, 1.00], [60, 0.34, 0.63, 1.00], [76, 0.62, 0.80, 1.00], [83, 0.93, 0.94, 0.93], [87, 1.00, 0.90, 0.52], [90, 1.00, 0.68, 0.18], [91.5, 1.00, 0.52, 0.10]]
const EVENING = [...DAY, [94, 0.96, 0.33, 0.16], [96, 0.80, 0.21, 0.27], [99, 0.50, 0.16, 0.43], [102, 0.26, 0.14, 0.50], [108, 0.06, 0.07, 0.28], [114, 0.01, 0.02, 0.16]]
const MORNING = [...DAY, [94, 1.00, 0.42, 0.30], [96, 0.93, 0.35, 0.48], [99, 0.62, 0.30, 0.62], [102, 0.34, 0.24, 0.62], [108, 0.06, 0.08, 0.30], [114, 0.01, 0.02, 0.16]]

// How much of their saturation is left, with the same hue and as light as before. The blue of the day
// has less than the rest; it is gone by 83°, where the path is nearly white
const SATURATION = 0.95, SATURATION_OF_BLUE = 0.75, LAST_BLUE = 76

// Between two of these the colour is worked out as the eye sees it (Oklab), not as the screen makes
// it: every step looks as large as the next, and nothing turns grey or dark on the way.
const toLight = (c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
const fromLight = (c) => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
function toEye([r, g, b]) {
  [r, g, b] = [toLight(r), toLight(g), toLight(b)]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromEye([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map(c => fromLight(Math.min(1, Math.max(0, c))))
}

// One colour for every tenth of a degree, on a curve through the colours above that has no corners
// and never goes past them
const FINE = 10, LAST = 114
function drawOut(stops) {
  const at = stops.map(([angle]) => angle), count = stops.length
  const seen = stops.map(([angle, ...colour]) => {
    const [L, a, b] = toEye(colour), left = angle <= LAST_BLUE ? SATURATION_OF_BLUE : SATURATION
    return [L, a * left, b * left]
  })
  const slopes = [0, 1, 2].map(k => {
    const rise = at.slice(1).map((x, i) => (seen[i + 1][k] - seen[i][k]) / (x - at[i]))
    return at.map((_, i) => {
      if (i === 0 || i === count - 1 || rise[i - 1] * rise[i] <= 0) return 0
      const before = at[i] - at[i - 1], after = at[i + 1] - at[i]
      return (3 * (before + after)) / ((2 * after + before) / rise[i - 1] + (after + 2 * before) / rise[i])
    })
  })
  const colours = []
  for (let n = 0, i = 0; n <= LAST * FINE; n++) {
    const angle = n / FINE
    while (i < count - 2 && angle > at[i + 1]) i++
    const wide = at[i + 1] - at[i], t = (angle - at[i]) / wide
    colours.push(fromEye([0, 1, 2].map(k =>
      (2 * t ** 3 - 3 * t ** 2 + 1) * seen[i][k] + (t ** 3 - 2 * t ** 2 + t) * wide * slopes[k][i]
      + (-2 * t ** 3 + 3 * t ** 2) * seen[i + 1][k] + (t ** 3 - t ** 2) * wide * slopes[k][i + 1])))
  }
  return colours
}
const evenings = drawOut(EVENING), mornings = drawOut(MORNING)

/**
 * Colour mode.
 * @param {number} sunAngle
 * @param {number | boolean} evening - 1 or true while the sun goes down, 0 or false while it comes up.
 *   In between when it does neither, as at the bottom of a short northern night: then the colour is
 *   in between as well, and the path has no jump from the colours of one to those of the other
 */
export function lightColour(sunAngle, evening = 1) {
  const place = Math.min(LAST, Math.max(0, sunAngle)) * FINE, i = Math.min(LAST * FINE - 1, Math.floor(place)), t = place - i, e = Math.min(1, Math.max(0, +evening))
  const [r, g, b] = [0, 1, 2].map(k => {
    const down = evenings[i][k] + (evenings[i + 1][k] - evenings[i][k]) * t, up = mornings[i][k] + (mornings[i + 1][k] - mornings[i][k]) * t
    return up + (down - up) * e
  })
  return { r, g, b }
}

/** Paper Mode: white by day, black by night. */
export function paperColour(sunAngle) {
  const value = sunAngle < 85 ? 1 : sunAngle < 100 ? 1 - (sunAngle - 85) / 15 : 0
  return { r: value, g: value, b: value }
}

/** How dark the sky is, from 0 by day to 1 at night: from just before sunset to the end of twilight. */
export function skyDarkness(sunAngle) {
  const t = Math.min(1, Math.max(0, (sunAngle - 86) / 22))
  return t * t * t * (t * (6 * t - 15) + 10)
}
