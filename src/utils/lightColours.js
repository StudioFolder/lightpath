// The colours of a flight path, by the light at each point. Angles are the sun's distance from
// straight overhead, so 90° is the horizon. The bands meet the twilight lines on the globe:
//    90°  sun on the horizon
//    96°  end of civil twilight
//   102°  end of nautical twilight
//   108°  end of astronomical twilight, full night

/** Colour mode. Sunset turns to violet, sunrise to pink. */
export function lightColour(sunAngle, isSunset) {
  if (sunAngle < 87) {
    // Full daylight: vivid sky blue, holding right up to near the horizon
    const t = (sunAngle / 87) ** 2
    return { r: 0.15 + t * 0.80, g: 0.50 + t * 0.45, b: 1.00 - t * 0.55 }
  }
  if (sunAngle < 91) {
    // Golden hour: a short burst of warm colours around the horizon
    const t = (sunAngle - 87) / 4
    return { r: 1.00, g: 0.95 - t * 0.55, b: 0.45 - t * 0.45 }
  }
  if (sunAngle < 96) {
    const t = (sunAngle - 91) / 5
    return isSunset
      ? { r: 1.00 - t * 0.35, g: 0.40 - t * 0.37, b: 0.00 + t * 0.12 }
      : { r: 1.00 - t * 0.10, g: 0.40 - t * 0.30, b: 0.00 + t * 0.25 }
  }
  if (sunAngle < 102) {
    const t = (sunAngle - 96) / 6
    return isSunset
      ? { r: 0.65 - t * 0.50, g: 0.03, b: 0.12 + t * 0.20 }
      : { r: 0.90 - t * 0.45, g: 0.10 - t * 0.05, b: 0.25 + t * 0.15 }
  }
  if (sunAngle < 108) {
    const t = (sunAngle - 102) / 6
    return isSunset
      ? { r: 0.15 - t * 0.12, g: 0.03 - t * 0.01, b: 0.32 - t * 0.15 }
      : { r: 0.35 - t * 0.32, g: 0.05 - t * 0.03, b: 0.55 - t * 0.38 }
  }
  if (sunAngle < 114) {
    const t = (sunAngle - 108) / 6
    return { r: 0.03 - t * 0.02, g: 0.02, b: 0.17 - t * 0.01 }
  }
  return { r: 0.01, g: 0.02, b: 0.16 }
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
