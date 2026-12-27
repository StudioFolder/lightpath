// Turns an FR24 flight track into the path the client draws and plays back.
// The leading underscore keeps Vercel from publishing this file as an endpoint.
//
// The aim is to have the plane in the right place at the right time, so the sun
// and moon are right, on a calm curve. Small turns, approach patterns and holding
// loops are left out on purpose: they would make the plane icon twitch and spin.

const EARTH_RADIUS_KM = 6371;
const RAD = Math.PI / 180;

// Evenly spaced points: one every 300 km, but enough to shape a short flight and
// not so many that small turns come back on a long one
const POINT_SPACING_KM = 300;
const MIN_POINTS = 12;
const MAX_POINTS = 40;

const SAMPLES     = 400; // resolution of the smoothing itself
const MAX_LOOP_KM = 200; // longest stretch still taken for a loop (a holding lap is about 50)

// Smoothing distance, kept between a minimum and maximum share of the flight:
// short flights play back in 2-3 seconds, so they need relatively more.
const SMOOTHING_KM = 150;
const SMOOTHING_MIN = 0.03;
const SMOOTHING_MAX = 0.08;

const dot   = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function toUnit(lat, lon) {
  const cosLat = Math.cos(lat * RAD);
  return [cosLat * Math.cos(lon * RAD), cosLat * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

function toLatLon(v) {
  const round = (deg) => Math.round(deg * 1e4) / 1e4 + 0; // + 0 turns -0 into 0
  return { lat: round(Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD), lon: round(Math.atan2(v[1], v[0]) / RAD) };
}

function angleBetween(a, b) {
  const chord = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return 2 * Math.asin(Math.min(1, chord / 2));
}

function slerp(a, b, t) {
  const angle = angleBetween(a, b);
  if (angle < 1e-9) return a;
  const s = Math.sin(angle);
  const wa = Math.sin((1 - t) * angle) / s;
  const wb = Math.sin(t * angle) / s;
  return [wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2]];
}

// Distance flown up to each point, in km
function distances(points) {
  const result = [0];
  for (let i = 1; i < points.length; i++) {
    result.push(result[i - 1] + angleBetween(points[i - 1].v, points[i].v) * EARTH_RADIUS_KM);
  }
  return result;
}

// Where the path crosses itself, continue from the second pass. The time spent in
// the loop stays, as a slower stretch once smoothed.
function cutLoops(points) {
  const km = distances(points);
  const result = [points[0]];
  let i = 0;
  while (i < points.length - 1) {
    const a = points[i].v, b = points[i + 1].v;
    const plane = cross(a, b);
    let next = i + 1;
    for (let j = i + 2; j < points.length - 1 && km[j] - km[i] <= MAX_LOOP_KM; j++) {
      const c = points[j].v, d = points[j + 1].v;
      if (dot(plane, c) * dot(plane, d) >= 0) continue;
      const otherPlane = cross(c, d);
      if (dot(otherPlane, a) * dot(otherPlane, b) >= 0) continue;
      next = j + 1;
      break;
    }
    result.push(points[next]);
    i = next;
  }
  return result;
}

// count + 1 points evenly spaced along the path. Gaps in coverage are bridged by
// the shortest line between their ends, at constant speed.
function resample(points, count) {
  const km = distances(points);
  const total = km[km.length - 1];
  const result = [];
  let i = 0;
  for (let k = 0; k <= count; k++) {
    const target = (k / count) * total;
    while (i < points.length - 2 && km[i + 1] < target) i++;
    const span = km[i + 1] - km[i];
    const t = span > 0 ? Math.min(1, Math.max(0, (target - km[i]) / span)) : 0;
    result.push({ v: slerp(points[i].v, points[i + 1].v, t), ms: points[i].ms + t * (points[i + 1].ms - points[i].ms) });
  }
  return result;
}

// Gaussian average of position and time over neighbouring points. Both ends stay
// where they are, and time never runs backwards.
function smooth(points, sigma) {
  const last = points.length - 1;
  const reach = Math.ceil(3 * sigma);
  const rows = points.map(p => [...p.v, p.ms]);
  const at = (i) => {
    if (i >= 0 && i <= last) return rows[i];
    // Beyond an end, mirror the path through it
    const end = rows[i < 0 ? 0 : last];
    const mirrored = rows[Math.min(last, Math.max(0, i < 0 ? -i : 2 * last - i))];
    return end.map((value, k) => 2 * value - mirrored[k]);
  };

  return points.map((_, i) => {
    const sum = [0, 0, 0, 0];
    let weights = 0;
    for (let k = -reach; k <= reach; k++) {
      const weight = Math.exp(-(k * k) / (2 * sigma * sigma));
      const row = at(i + k);
      for (let axis = 0; axis < 4; axis++) sum[axis] += weight * row[axis];
      weights += weight;
    }
    const length = Math.hypot(sum[0], sum[1], sum[2]);
    return { v: [sum[0] / length, sum[1] / length, sum[2] / length], ms: sum[3] / weights };
  });
}

/**
 * Cut a track to the time in the air and reduce it to a smooth, timed path.
 *
 * When FR24 has no take-off or landing time, the first point off the ground and
 * the last recorded point stand in for them.
 *
 * @param {Array<{ timestamp: string, lat: number, lon: number, alt: number }>} track
 * @param {string | null} takeoff - datetime_takeoff from the flight summary
 * @param {string | null} landed  - datetime_landed from the flight summary
 * @returns {{ path: Array<{ lat: number, lon: number, offsetMs: number }>, totalDurationMs: number }}
 *   Offsets count from take-off. path is empty when the track has fewer than two
 *   usable points.
 */
export function trackToPath(track, takeoff, landed) {
  const none = { path: [], totalDurationMs: 0 };
  const points = track
    .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon))
    .map(p => ({ v: toUnit(p.lat, p.lon), alt: p.alt, ms: new Date(p.timestamp).getTime() }))
    .filter(p => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms);
  if (points.length < 2) return none;

  const startMs = takeoff ? new Date(takeoff).getTime() : (points.find(p => p.alt > 0) ?? points[0]).ms;
  const endMs = landed ? new Date(landed).getTime() : points[points.length - 1].ms;
  const airborne = points.filter(p => p.ms >= startMs && p.ms <= endMs);
  if (airborne.length < 2) return none;

  const direct = cutLoops(airborne);
  const lengthKm = distances(direct).at(-1);
  if (!(lengthKm > 0)) return none;

  const share = Math.min(SMOOTHING_MAX, Math.max(SMOOTHING_MIN, SMOOTHING_KM / lengthKm));
  const count = Math.round(Math.min(MAX_POINTS, Math.max(MIN_POINTS, lengthKm / POINT_SPACING_KM)));
  const path = resample(smooth(resample(direct, SAMPLES), share * SAMPLES), count);

  return {
    path: path.map(p => ({ ...toLatLon(p.v), offsetMs: Math.max(0, Math.round(p.ms - startMs)) })),
    totalDurationMs: endMs - startMs,
  };
}
