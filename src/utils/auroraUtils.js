// Aurora calculations for Lightpath. No drawing code here, so it can move into src/utils as it is.
//
// Where the aurora is:      Feldstein–Starkov oval (Starkov 1994, coefficients in Sigernes et al. 2011)
// How strong it is:         OVATION Prime electron energy flux (Newell et al. 2009), the model behind NOAA's map,
//                           tied to Kp through hemispheric power (Zhang & Paxton 2008)
// Magnetic coordinates:     AACGM-v2, epoch 2027 (Shepherd 2014)
// Who can see it:           on ordinary nights, the Finnish Meteorological Institute's counts of nights with aurora;
//                           in storms, Case, MacDonald & Viereck 2016
// How active a night is:    GFZ Potsdam Kp record, 2015–2026

const D2R = Math.PI / 180, R2D = 180 / Math.PI
export const RE = 6371.2
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export const mod = (x, m) => ((x % m) + m) % m
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const lerp = (a, b, t) => a + (b - a) * t

function bytes(b64) {
  const s = atob(b64), u = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i)
  return u
}

let T = null
export function loadTables(json) {
  const i16 = b => { const u = bytes(b); return new Int16Array(u.buffer, 0, u.length / 2) }
  const toF = a => { const f = new Float32Array(a.length); for (let i = 0; i < a.length; i++) f[i] = a[i] / 32767; return f }
  T = { ...json, flux: bytes(json.flux), fwd: toF(i16(json.fwd)), inv: toF(i16(json.inv)) }
  const [nLat, nLon] = T.fwdShape               // each pole is one point: give its whole row one value
  for (const y of [0, nLat - 1]) for (let c = 0; c < 3; c++) {
    let m = 0
    for (let x = 0; x < nLon; x++) m += T.fwd[(y * nLon + x) * 3 + c] / nLon
    for (let x = 0; x < nLon; x++) T.fwd[(y * nLon + x) * 3 + c] = m
  }
  return T
}
export const tables = () => T

// ---------- sun ----------
export function subsolar(ms) {
  const n = ms / 86400000 + 2440587.5 - 2451545.0
  const L = mod(280.460 + 0.9856474 * n, 360)
  const g = mod(357.528 + 0.9856003 * n, 360) * D2R
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R
  const eps = (23.439 - 0.0000004 * n) * D2R
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) * R2D
  const gmst = mod(280.46061837 + 360.98564736629 * n, 360)
  return { lat: Math.asin(Math.sin(eps) * Math.sin(lam)) * R2D, lon: mod(ra - gmst + 180, 360) - 180 }
}
export function sunAltitude(lat, lon, ss) {
  const a = lat * D2R, b = ss.lat * D2R
  return Math.asin(clamp(Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos((lon - ss.lon) * D2R), -1, 1)) * R2D
}
// 0 while the sky is too bright, 1 once it is fully dark
export const darkness = sunAlt => 1 - smoothstep(-16, -10, sunAlt)

export function dayOfYear(ms) {
  const d = new Date(ms)
  return (ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1
}

// ---------- magnetic coordinates ----------
// Cubic interpolation on the 2° grid, so the contours drawn from it have no kinks
const cub = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
export function magVector(lat, lon, out = [0, 0, 0]) {
  const [nLat, nLon] = T.fwdShape
  const y = clamp((lat + 90) / 2, 0, nLat - 1), x = mod(lon, 360) / 2
  const y0 = Math.min(Math.floor(y), nLat - 2), x0 = Math.floor(x), ty = y - y0, tx = x - x0
  for (let c = 0; c < 3; c++) {
    const r = []
    for (let j = -1; j <= 2; j++) {
      const over = y0 + j < 0 || y0 + j > nLat - 1, yy = y0 + j < 0 ? -(y0 + j) : over ? 2 * (nLat - 1) - (y0 + j) : y0 + j, q = []     // past a pole, carry on down the other side
      for (let i = -1; i <= 2; i++) q.push(T.fwd[(yy * nLon + mod(x0 + i + (over ? nLon / 2 : 0), nLon)) * 3 + c])
      r.push(cub(q[0], q[1], q[2], q[3], tx))
    }
    out[c] = cub(r[0], r[1], r[2], r[3], ty)
  }
  const n = Math.hypot(out[0], out[1], out[2])
  out[0] /= n; out[1] /= n; out[2] /= n
  return out
}
/**
 * magVector for the whole globe at once, many times faster: first along the latitudes of the 2° grid, then between them.
 * @param {number} width - columns, from 0° eastwards
 * @param {number} height - rows, from pole to pole, the south first
 * @returns {Float32Array} four numbers for each place, the last one 0
 */
export function magGrid(width, height) {
  const [nLat, nLon] = T.fwdShape
  const across = new Float64Array(nLat * width * 3), grid = new Float32Array(width * height * 4)
  for (let i = 0; i < width; i++) {
    const x = i * 180 / width, x0 = Math.floor(x), [a, b, c, d] = [-1, 0, 1, 2].map(k => mod(x0 + k, nLon) * 3)
    for (let y = 0; y < nLat; y++) for (let k = 0; k < 3; k++) {
      const row = y * nLon * 3 + k
      across[(y * width + i) * 3 + k] = cub(T.fwd[row + a], T.fwd[row + b], T.fwd[row + c], T.fwd[row + d], x - x0)
    }
  }
  for (let j = 0; j < height; j++) {
    const y = j * (nLat - 1) / (height - 1), y0 = Math.min(Math.floor(y), nLat - 2)
    const rows = [-1, 0, 1, 2].map(k => {      // past a pole, carry on down the other side
      const isOver = y0 + k < 0 || y0 + k > nLat - 1
      return { from: (y0 + k < 0 ? -(y0 + k) : isOver ? 2 * (nLat - 1) - (y0 + k) : y0 + k) * width, turn: isOver ? width / 2 : 0 }
    })
    for (let i = 0; i < width; i++) {
      const [a, b, c, d] = rows.map(({ from, turn }) => (from + (i + turn) % width) * 3)
      const v = [0, 1, 2].map(k => cub(across[a + k], across[b + k], across[c + k], across[d + k], y - y0)), n = Math.hypot(...v)
      for (let k = 0; k < 3; k++) grid[(j * width + i) * 4 + k] = v[k] / n
    }
  }
  return grid
}
export function toMag(lat, lon) {
  const v = magVector(lat, lon)
  return { mlat: Math.asin(clamp(v[2], -1, 1)) * R2D, mlon: Math.atan2(v[1], v[0]) * R2D }
}
// Magnetic → geographic unit vector (x to 0°, z to the pole), at 110 km (level 0) or 300 km (level 1)
export function fromMag(mlat, mlon, level = 0) {
  const [, , nM, nL] = T.invShape, h = mlat >= 0 ? 0 : 1
  const y = clamp(Math.abs(mlat) - 44, 0, nM - 1), x = mod(mlon, 360) / 3
  const y0 = Math.min(Math.floor(y), nM - 2), x0 = Math.floor(x), ty = y - y0, tx = x - x0
  const at = (j, i, c) => T.inv[(((h * 2 + level) * nM + j) * nL + mod(i, nL)) * 3 + c]
  const v = [0, 1, 2].map(c => lerp(lerp(at(y0, x0, c), at(y0, x0 + 1, c), tx), lerp(at(y0 + 1, x0, c), at(y0 + 1, x0 + 1, c), tx), ty))
  const n = Math.hypot(...v)
  return v.map(a => a / n)
}
// Magnetic longitude facing the sun; magnetic local time is 12 h there
export function sunMagLon(ms) {
  const d = new Date(ms), h = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600
  const x = mod((dayOfYear(ms) - 1) / 365.25 * 24, 24), i = Math.floor(x), j = Math.floor(h), fx = x - i, fy = h - j
  const g = (a, b) => T.sunOff[a % 24][b % 24]
  return lerp(lerp(g(i, j), g(i + 1, j), fx), lerp(g(i, j + 1), g(i + 1, j + 1), fx), fy) - 15 * (h - 12)
}
export const mltOf = (mlon, sunMlon) => mod(12 + (mlon - sunMlon) / 15, 24)

// ---------- the oval ----------
// Seven numbers per boundary (four amplitudes, three phases) for a given Kp
export function ovalCoefficients(kp) {
  const AL = 18 - 12.3 * kp + 27.2 * kp ** 2 - 2 * kp ** 3, L = Math.log10(Math.abs(AL))
  const f = M => M[0].map((_, j) => M[0][j] + M[1][j] * L + M[2][j] * L * L + M[3][j] * L ** 3)
  return { eq: f(T.starkov.eq), pole: f(T.starkov.pole), diff: f(T.starkov.diff) }
}
export function boundary(c, mlt) {
  const r = 15 * D2R
  return 90 - (c[0] + c[1] * Math.cos(r * (mlt + c[4])) + c[2] * Math.cos(r * (2 * mlt + c[5])) + c[3] * Math.cos(r * (3 * mlt + c[6])))
}

// ---------- how strong ----------
function seasonWeights(doy) {
  const w = [0, 0, 0, 0]                      // winter, spring, summer, autumn (boreal)
  if (doy >= 79 && doy < 171) { w[2] = 1 - (171 - doy) / 92; w[1] = 1 - w[2] }
  else if (doy >= 171 && doy < 263) { w[3] = 1 - (263 - doy) / 92; w[2] = 1 - w[3] }
  else if (doy >= 263 && doy < 354) { w[0] = 1 - (354 - doy) / 91; w[3] = 1 - w[0] }
  else { const d = doy >= 354 ? doy - 365 : doy; w[1] = clamp(1 - (79 - d) / 90, 0, 1); w[0] = 1 - w[1] }
  return w
}
// Electron energy flux, erg cm⁻² s⁻¹: [kp][mlat 45–90][mlt half-hours]
export function fluxFields(doy, south) {
  const w = seasonWeights(south ? mod(365 - doy, 365) : doy), [, nK, nM, nT] = T.fluxShape
  return Array.from({ length: nK }, (_, k) => {
    const F = new Float32Array(nM * nT), at = (s, i) => 10 * (T.flux[(s * nK + k) * nM * nT + i] / 255) ** 2
    // Rows from the outer edge of the oval (half its peak) towards the equator
    const outside = (f, t, each) => {
      let peak = 0, m = 0
      for (let r = 0; r < nM; r++) peak = Math.max(peak, f(r * nT + t))
      while (m < nM - 1 && f(m * nT + t) < peak / 2) m++
      for (m--; m >= 0; m--) each(m * nT + t)
    }
    for (let s = 0; s < 4; s++) if (w[s] > 0) {
      for (let i = 0; i < F.length; i++) F[i] += w[s] * at(s, i)
      // OVATION Prime's autumn fits leave a false second ring near 50–55° magnetic latitude: 3 to 6 times the light of the other
      // seasons there, though they agree inside the oval. The equinoxes are alike, so outside the oval spring is the limit.
      if (s === 3) for (let t = 0; t < nT; t++) outside(i => at(3, i), t, i => { F[i] -= w[3] * Math.max(0, at(3, i) - at(1, i)) })
    }
    // Outside the oval the aurora can only get weaker towards the equator
    for (let t = 0; t < nT; t++) outside(i => F[i], t, i => { F[i] = Math.min(F[i], F[i + nT]) })
    return F
  })
}
// Flux → chance of seeing it. 1 erg cm⁻² s⁻¹ is the usual limit for the naked eye; the ceiling is how often
// aurora was really seen when the model said it would be (86%, Machol et al. 2012).
export const SEEN_CEILING = 0.86
export const pSeen = f => SEEN_CEILING * f * f / (1 + f * f)

// Who can see it. On an ordinary night the eye picks out the oval of Feldstein and Starkov, not the faint glow on its
// equator side, where the model has much of its energy; and only from close by: in full overhead, not at all from 6°
// away. Both limits are set on the Finnish Meteorological Institute's counts of dark, clear nights with aurora: 75% at
// Kilpisjärvi, 50% in Lapland, 25% around Oulu, one a month in Helsinki. In a storm the whole glow is bright and shows
// from far: from Kp 4 to Kp 7 the limits ease to all of the energy, seen from 4° to 12° away (Case et al. 2016 found
// the limit of real sightings 8° from the oval, in the storms of spring 2015).
const OVAL_EDGE = 1                             // degrees over which the oval's edges are soft: they are averages
const CLOSE = [0, 6], FAR = [4, 12]             // degrees at which the view starts to fade and is gone: ordinary nights, storms
const stormAt = kp => smoothstep(4, 7, kp)
const inOval = (oval, mlat, mlt) => {
  const edge = boundary(oval.eq, mlt), pole = boundary(oval.pole, mlt)
  return smoothstep(edge - OVAL_EDGE, edge + OVAL_EDGE, mlat) * (1 - smoothstep(pole - OVAL_EDGE, pole + OVAL_EDGE, mlat))
}
// Straight overhead is out of view from a side window (same limits as the moon)
const CRUISE_KM = 11, AURORA_KM = 110           // height of the aircraft, and of the bright lower edge of the aurora
const elevation = d => Math.atan2(Math.cos(d * D2R) - (RE + CRUISE_KM) / (RE + AURORA_KM), Math.sin(d * D2R)) * R2D
const inWindow = d => 1 - clamp((elevation(d) - 45) / 30, 0, 1)
// Degrees above the horizon you see from the window, which from cruise height lies about 3.4° below level
export const angleAbove = d => elevation(d) + Math.acos(RE / (RE + CRUISE_KM)) * R2D

export const G = { m0: 35, dm: 1, nM: 56, nT: 48 }     // grid of the chance fields: |mlat| 35–90, MLT 0–24
// For every place and hour, the best view of the aurora in any direction, split into the half of the sky towards the
// magnetic pole and the half towards the equator
let looks = null
function lookTable() {
  const out = []
  for (let i = 0; i < G.nM; i++) {
    const a = (G.m0 + i * G.dm) * D2R, row = { pole: [], equator: [] }
    for (let d = 0.5; d < FAR[1]; d += d < 2 ? 0.5 : 1) for (const az of [-89, -60, -30, 0, 30, 60, 89]) for (const half of ['pole', 'equator']) {
      const w = inWindow(d); if (w <= 0) continue
      const A_ = (half === 'pole' ? az : 180 - az) * D2R, g = d * D2R
      const la = Math.asin(clamp(Math.sin(a) * Math.cos(g) + Math.cos(a) * Math.sin(g) * Math.cos(A_), -1, 1))
      const dl = Math.atan2(Math.sin(A_) * Math.sin(g) * Math.cos(a), Math.cos(g) - Math.sin(a) * Math.sin(la))
      const y = (la * R2D - G.m0) / G.dm; if (y < 0) continue
      const y0 = Math.min(Math.floor(y), G.nM - 2), x = mod(dl * R2D / 7.5, G.nT), x0 = Math.floor(x)
      row[half].push(y0, y - y0, x0, x - x0, w, angleAbove(d), d * 2)
    }
    out.push({ pole: new Float32Array(row.pole), equator: new Float32Array(row.equator) })      // seven numbers per direction, packed: read a million times per flight
  }
  return out
}
const FIELDS = ['pole', 'equator', 'any', 'poleAngle', 'equatorAngle']
// flux holds the strength at one Kp level after another, starting at firstKp
export function chanceFields(flux, firstKp = 0) {
  looks ??= lookTable()
  const [, , nFM, nFT] = T.fluxShape, { nM, nT } = G
  return flux.map((F, level) => {
    const kp = firstKp + level, storm = stormAt(kp), oval = ovalCoefficients(kp)
    const fade = Float32Array.from({ length: FAR[1] * 2 }, (_, j) => 1 - smoothstep(lerp(CLOSE[0], FAR[0], storm), lerp(CLOSE[1], FAR[1], storm), j / 2))      // by half degrees of distance
    let p = new Float32Array(nM * nT)
    for (let i = 0; i < nM; i++) {
      const mlat = G.m0 + i * G.dm, y = mlat - 45
      if (y >= 0) for (let t = 0; t < nT; t++) p[i * nT + t] = pSeen(F[Math.min(Math.round(y), nFM - 1) * nFT + t] * lerp(inOval(oval, mlat, t / 2), 1, storm))
    }
    // Light smoothing over about an hour of local time, as NOAA does, to even out the satellite counts
    const K = [0.06, 0.24, 0.4, 0.24, 0.06], q = new Float32Array(p.length)
    for (let i = 0; i < nM; i++) for (let t = 0; t < nT; t++) for (let k = -2; k <= 2; k++) q[i * nT + t] += K[k + 2] * p[i * nT + mod(t + k, nT)]
    p = q
    // Next to each chance, the chance times the angle at which to look for it: kept as a product so it can be averaged
    // and interpolated like the chance itself, then divided by it at the end (see angleOf)
    const res = Object.fromEntries(FIELDS.map(name => [name, new Float32Array(p.length)]))
    for (let i = 0; i < nM; i++) for (const half of ['pole', 'equator']) for (let t = 0; t < nT; t++) {
      let best = 0, sum = 0, total = 0
      const look = looks[i][half]
      for (let n = 0; n < look.length; n += 7) {
        const ty = look[n + 1], tx = look[n + 3], a = (t + look[n + 2]) % nT, b = (a + 1) % nT, o = look[n] * nT
        const v = look[n + 4] * fade[look[n + 6]] * ((p[o + a] * (1 - tx) + p[o + b] * tx) * (1 - ty) + (p[o + nT + a] * (1 - tx) + p[o + nT + b] * tx) * ty)
        if (v > best) best = v
        const weight = v * v * v * v         // directions nearly as good as the best count, much weaker ones don't
        sum += weight * look[n + 5]; total += weight
      }
      res[half][i * nT + t] = best
      res[`${half}Angle`][i * nT + t] = total > 0 ? best * sum / total : 0
    }
    // Directions lose their meaning at the magnetic pole itself: ease every hour into the same value there
    for (const [pole, equator] of [[res.pole, res.equator], [res.poleAngle, res.equatorAngle]]) for (const f of [pole, equator]) for (let i = nM - 13; i < nM; i++) {
      let m = 0; for (let t = 0; t < nT; t++) m += Math.max(pole[i * nT + t], equator[i * nT + t]) / nT
      const k = smoothstep(nM - 14, nM - 3, i); for (let t = 0; t < nT; t++) f[i * nT + t] += (m - f[i * nT + t]) * k
    }
    for (let i = 0; i < p.length; i++) res.any[i] = Math.max(res.pole[i], res.equator[i])
    // Even out the last grid steps (under 1° of latitude, half an hour of local time)
    for (const f of Object.values(res)) for (let pass = 0; pass < 2; pass++) {
      const g = f.slice()
      for (let i = 0; i < nM; i++) {
        const o = i * nT, up = Math.max(i - 1, 0) * nT, down = Math.min(i + 1, nM - 1) * nT
        for (let t = 0; t < nT; t++) {
          const l = (t + nT - 1) % nT, r = (t + 1) % nT
          f[o + t] = 0.25 * g[o + t] + 0.125 * (g[up + t] + g[down + t] + g[o + l] + g[o + r]) + 0.0625 * (g[up + l] + g[up + r] + g[down + l] + g[down + r])
        }
      }
    }
    return res
  })
}
export function sampleField(f, amlat, mlt) {
  const y = (amlat - G.m0) / G.dm
  if (y < 0) return 0
  const y0 = Math.min(Math.floor(y), G.nM - 2), ty = Math.min(y - y0, 1), x = mlt * 2, x0 = Math.floor(x), tx = x - x0
  const a = x0 % G.nT, b = (x0 + 1) % G.nT
  return lerp(lerp(f[y0 * G.nT + a], f[y0 * G.nT + b], tx), lerp(f[(y0 + 1) * G.nT + a], f[(y0 + 1) * G.nT + b], tx), ty)
}
export function blend(fields, weights) {
  const out = {}
  for (const c of FIELDS) { out[c] = new Float32Array(G.nM * G.nT); fields.forEach((f, k) => { if (weights[k] > 0) for (let i = 0; i < out[c].length; i++) out[c][i] += weights[k] * f[c][i] }) }
  return out
}
// The chance fields for one day, hemisphere and whole Kp level, worked out the first time they are needed
const levels = new Map(), fluxes = new Map()
const remember = (map, limit, key, make) => {
  if (!map.has(key)) { if (map.size >= limit) map.clear(); map.set(key, make()) }
  return map.get(key)
}
function chanceLevel(day, south, k) {
  return remember(levels, 60, `${day} ${south} ${k}`, () =>
    chanceFields([remember(fluxes, 4, `${day} ${south}`, () => fluxFields(day, south))[k]], k)[0])
}

// ---------- how active ----------
// kp = null: the record for that time of year. Otherwise the chosen level.
export function kpWeights(ms, kp) {
  if (kp == null) return T.pk[new Date(ms).getUTCMonth()]
  const w = new Array(10).fill(0), k = Math.min(Math.floor(kp), 8)
  w[k] = 1 - (kp - k); w[k + 1] = kp - k
  return w
}
export function medianKp(ms) {
  let s = 0; const w = T.pk[new Date(ms).getUTCMonth()]
  for (let k = 0; k < 10; k++) { if (s + w[k] >= 0.5) return k - 0.5 + (0.5 - s) / w[k]; s += w[k] }
  return 9
}

// ---------- the flight ----------
export function greatCircle(from, to, n) {
  const v = ([la, lo]) => [Math.cos(la * D2R) * Math.cos(lo * D2R), Math.cos(la * D2R) * Math.sin(lo * D2R), Math.sin(la * D2R)]
  const a = v(from), b = v(to), ang = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)), out = []
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), p = Math.sin((1 - f) * ang) / Math.sin(ang), q = Math.sin(f * ang) / Math.sin(ang)
    out.push([0, 1, 2].map(c => p * a[c] + q * b[c]))
  }
  return { points: out, km: ang * RE }
}
export const latLonOf = v => ({ lat: Math.asin(clamp(v[2], -1, 1)) * R2D, lon: Math.atan2(v[1], v[0]) * R2D })
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = a => { const n = Math.hypot(...a); return a.map(x => x / n) }

// What can be seen of the aurora from points along a flight, evenly spaced or not. Points are unit vectors (x to 0°, z to the
// north pole) with the time (ms) at each. kpAt gives the activity at a moment; without it, any night at that time of year.
export function seeAlong(points, times, kpAt = null) {
  const n = points.length, mid = (times[0] + times[n - 1]) / 2, day = Math.round(dayOfYear(mid)), weights = kpAt ? null : kpWeights(mid, null), means = {}
  const meanOf = south => means[south] ??= blend(weights.map((w, k) => w > 0 ? chanceLevel(day, south, k) : null), weights)
  const readerFor = (south, ms) => {
    if (!kpAt) { const f = meanOf(south); return (name, am, mlt) => sampleField(f[name], am, mlt) }
    const kp = clamp(kpAt(ms), 0, 9), k = Math.min(Math.floor(kp), 8), t = kp - k, a = chanceLevel(day, south, k), b = t > 0 ? chanceLevel(day, south, k + 1) : a
    return (name, am, mlt) => lerp(sampleField(a[name], am, mlt), sampleField(b[name], am, mlt), t)
  }
  const S = points.map((p, i) => {
    const ms = times[i], { lat, lon } = latLonOf(p), { mlat, mlon } = toMag(lat, lon), sunAlt = sunAltitude(lat, lon, subsolar(ms))
    return { ms, p, lat, lon, mlat, mlon, mlt: mltOf(mlon, sunMagLon(ms)), sunAlt, dark: darkness(sunAlt) }
  })
  const isInRange = s => Math.abs(s.mlat) >= G.m0, isWorthIt = S.some(s => s.dark > 0 && isInRange(s))      // otherwise skip the work: daylight, or too far from both ovals
  S.forEach((s, i) => {
    const { p, mlat, mlon, mlt, dark } = s, am = Math.abs(mlat)
    // Direction along the magnetic meridian, towards the magnetic pole, on the ground plane
    let dir = [0, 0, 1]
    if (am > 44.5) {
      const h = Math.sign(mlat), q = fromMag(h * Math.min(am + 0.6, 89.9), mlon), r = fromMag(h * Math.max(am - 0.6, 44), mlon)
      dir = q.map((x, c) => x - r[c])
    }
    s.dir = unit(dir.map((x, c) => x - p[c] * dot(dir, p)))
    const next = points[Math.min(i + 1, n - 1)], prev = points[Math.max(i - 1, 0)]
    s.starboard = dot(s.dir, unit(cross(next.map((x, c) => x - prev[c]), p)))
    const read = isWorthIt && isInRange(s) ? readerFor(mlat < 0, s.ms) : () => 0
    for (const side of ['pole', 'equator']) {
      const chance = read(side, am, mlt)
      s[side] = dark * chance
      s[`${side}Angle`] = read(`${side}Angle`, am, mlt) / Math.max(chance, 1e-6)
    }
    s.any = dark * read('any', am, mlt)
    // Chance on each side of the cabin
    const across = clamp(Math.abs(s.starboard) / Math.cos(60 * D2R), 0, 1)      // little to see dead ahead or behind
    s.right = across * (s.starboard >= 0 ? s.pole : s.equator)
    s.left = across * (s.starboard >= 0 ? s.equator : s.pole)
  })
  return S
}

export function computeFlight({ from, to, depMs, kp, n = 480 }) {
  const { points, km } = greatCircle(from, to, n), durMs = km / 750 * 3600e3
  const midMs = depMs + durMs / 2, doy = dayOfYear(midMs), day = Math.round(doy), w = kpWeights(midMs, kp)
  const samples = seeAlong(points, points.map((_, i) => depMs + durMs * i / (n - 1)), kp == null ? null : () => kp)
  const byHemi = {}
  const fieldsFor = south => byHemi[south] ??= { mean: blend(w.map((x, k) => x > 0 ? chanceLevel(day, south, k) : null), w) }
  // Activity lasts for hours, so one level holds for the whole flight: average the best moment of each level
  const chance = w.reduce((sum, x, k) => x > 0
    ? sum + x * samples.reduce((best, s) => s.dark > 0 && Math.abs(s.mlat) >= G.m0 ? Math.max(best, s.dark * sampleField(chanceLevel(day, s.mlat < 0, k).any, Math.abs(s.mlat), s.mlt)) : best, 0)
    : sum, 0)
  return { samples, km, durMs, depMs, chance, weights: w, fieldsFor, doy, drawnKp: kp ?? medianKp(midMs) }
}
