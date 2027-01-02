import * as THREE from 'three'

// The glow of the air around the globe: a thin layer that takes its colour from the height of the
// sun. The colours are those air gives to sunlight: blue by day, paler as the sun goes down, gold
// and then orange where it sets, a dim red once the light has come all its way through the air,
// and then blue again, the blue of twilight. With the whole globe in view it is faint and nearly
// grey: there the path has to stand out. Beside the plane it has all its strength.
//
// Two things change the colours, as in the sky but more than in the sky, so that they can be told
// apart. The time of day: morning air is cooler and cleaner, so sunrise is rosier, and sunset more
// orange. And the season: there is more haze in summer, so the colours are paler, and purer in
// winter. Evening is where the sun is in the west; summer counts in full from 45 degrees of
// latitude at midsummer, and not at all in the tropics.
const AIR_TOP = 0.11
const FROM_AFAR = { strength: 0.3, saturation: 0.3 }
const SEASON = 0.5      // how much paler the colours are at midsummer, and purer at midwinter
const AIR_FRAGMENT = `
  precision highp float;
  uniform vec3 uSun; uniform vec3 uMoon; uniform float uMoonlight; uniform float uOpacity; uniform float uCloseness;
  varying vec3 vPosition;
  const int STEPS = 12;
  const float SHORT = 0.16, LONGER = 0.28;
  const vec3 GREY = vec3(0.3, 0.59, 0.11);
  vec3 gold, amber, ember;      // the colours of the low sun, by the time of day
  float purity;                 // and how pure they all are, by the season
  vec3 airColour(float angle) {
    vec3 c = mix(vec3(0.42, 0.62, 1.0), vec3(0.80, 0.86, 0.95), smoothstep(55.0, 84.0, angle));
    c = mix(c, gold, smoothstep(82.0, 89.0, angle));
    c = mix(c, amber, smoothstep(88.0, 92.5, angle));
    c = mix(c, ember, smoothstep(91.5, 95.5, angle));
    c = mix(c, vec3(0.17, 0.22, 0.46), smoothstep(94.0, 99.5, angle));
    c = mix(c, vec3(0.012, 0.018, 0.05), smoothstep(99.0, 111.0, angle));
    return max(mix(vec3(dot(c, GREY)), c, purity), 0.0);
  }
  void main() {
    vec3 o = cameraPosition, d = normalize(vPosition - o);
    float b = dot(o, d), h = b * b - dot(o, o), top = 2.0 + ${AIR_TOP}, q = h + top * top;
    if (q <= 0.0) discard;
    float t0 = max(0.0, -b - sqrt(q)), t1 = -b + sqrt(q);
    bool isGround = h + 4.0 > 0.0;
    if (isGround) t1 = -b - sqrt(h + 4.0);      // the ground is behind

    // The time of day and the season where the line of sight is lowest
    vec3 place = normalize(o + d * (isGround ? t1 : max(t0, -b)));
    vec3 east = cross(vec3(0.0, 1.0, 0.0), place), level = uSun - place * dot(place, uSun);
    float evening = clamp(-1.5 * dot(level, east) / max(length(level) * length(east), 0.0001), -1.0, 1.0);
    float summer = clamp(3.6 * place.y * uSun.y, -1.0, 1.0);
    float later = 0.5 + 0.5 * evening;      // 0 in the morning, 1 in the evening
    gold = mix(vec3(1.0, 0.87, 0.72), vec3(1.0, 0.79, 0.48), later);
    amber = mix(vec3(0.98, 0.63, 0.51), vec3(0.98, 0.51, 0.15), later);
    ember = mix(vec3(0.61, 0.33, 0.45), vec3(0.57, 0.21, 0.09), later);
    purity = 1.0 - ${SEASON.toFixed(2)} * summer;

    float dt = (t1 - t0) / float(STEPS), grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 sum = vec3(0.0);
    // Working out the colour is what takes time, and along a short way through the air it hardly changes:
    // there, steps share one colour, that of the place in the middle of their air
    int together = t1 - t0 < SHORT ? 3 : t1 - t0 < LONGER ? 2 : 1;
    for (int i = 0; i < STEPS; i += together) {
      float amount = 0.0, middle = 0.0;
      for (int j = i; j < i + together; j++) {
        float t = t0 + dt * (float(j) + 0.35 + 0.3 * grain), air = exp((2.0 - sqrt((t + b) * (t + b) - h)) / 0.020);
        amount += air;
        middle += t * air;
      }
      vec3 p = o + d * (middle / amount);
      float up = length(p) - 2.0, angle = degrees(acos(clamp(dot(p, uSun) / (2.0 + up), -1.0, 1.0)));
      vec3 light = airColour(angle - 60.0 * up);      // higher air sees the sun for longer
      if (uMoonlight > 0.0) light += vec3(0.055, 0.075, 0.115) * uMoonlight * smoothstep(-0.05, 0.35, dot(p, uMoon) / (2.0 + up));
      sum += light * amount * dt;
    }
    vec3 colour = 1.0 - exp(-1.9 * sum);
    colour = mix(vec3(dot(colour, GREY)), colour, mix(${FROM_AFAR.saturation.toFixed(2)}, 1.0, uCloseness));
    colour *= mix(${FROM_AFAR.strength.toFixed(2)}, 1.0, uCloseness) * uOpacity;
    vec3 u = fract(vec3(gl_FragCoord.xyx) * vec3(0.1031, 0.1030, 0.0973));
    u += dot(u, u.yxz + 33.33);
    gl_FragColor = vec4(max(colour + (fract((u.xxy + u.yxx) * u.zyx) - 0.5) / 255.0, 0.0), 1.0);
  }
`

/** Set uSun and uMoon to where they are, uMoonlight to how much light the moon gives (0 to 1), uCloseness to 0 for the whole globe and 1 beside the plane, and uOpacity to 0 for no air. */
export function createAir() {
  const material = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: new THREE.Vector3(1, 0, 0) }, uMoon: { value: new THREE.Vector3(-1, 0, 0) }, uMoonlight: { value: 0 }, uOpacity: { value: 0 }, uCloseness: { value: 0 } },
    vertexShader: 'varying vec3 vPosition; void main() { vPosition = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: AIR_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2 + AIR_TOP * 1.02, 128, 96), material)
  mesh.renderOrder = -1.5      // over the globe's shading, under the aurora
  mesh.frustumCulled = false
  return mesh
}
