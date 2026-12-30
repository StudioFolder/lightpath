import * as THREE from 'three'

// The glow of the air around the globe, worked out from what air does to sunlight instead of from
// chosen colours. Air scatters blue the most, so the day is blue and the light that has come a long
// way through it is orange, then red. Ozone, higher up, takes out orange and green: that is the
// blue of twilight, and its hint of purple. Haze near the ground whitens everything and glows
// towards the sun. All the colours on the horizon follow from these three.
//
// Haze is the one thing that changes with the season and the time of day: more of it in summer and
// in the evening, less in winter and in the morning. That is a rule of thumb, truest over land in the
// middle latitudes. The sun's own geometry (long summer twilights in the north) is already in where
// the sun is.
//
// Three things are not as they are. The air is drawn thicker (uThick), like the mountains. Twilight
// counts for more than its light (uDusk), as it does for an eye that has got used to it. And straight
// down there is less of it (uVeil), or the ground would turn blue.
//
// Same use as src/utils/air.js. The uniforms after uCloseness are for the study, to be fixed once chosen.

const KM = 2 / 6371
const AIR_TOP = 0.13      // of the mesh: enough for the thickest air of the study

const fragment = (steps) => `
  precision highp float;
  uniform vec3 uSun; uniform vec3 uMoon; uniform float uMoonlight; uniform float uOpacity; uniform float uCloseness;
  uniform float uThick; uniform float uStrength; uniform float uHaze; uniform float uDifference; uniform float uVeil; uniform float uDusk;
  varying vec3 vPosition;
  const int STEPS = ${steps};
  const float R = 2.0, KM = ${KM.toFixed(8)};

  // How much of red, green and blue is lost on the way straight up through all of each. Red is taken
  // at 650 nm: deeper than a screen's red, because the red that gets through a lot of air is the deepest
  const vec3 AIR = vec3(0.0554, 0.109, 0.213), OZONE = vec3(0.021, 0.027, 0.003), HAZE = vec3(0.087, 0.10, 0.125);

  // How much air a ray meets from a place out to space. r is the distance from the centre, mu the
  // cosine between the ray and straight up, H the height over which the air thins out by 2.7.
  // Chapman's function, as approximated by C. Schueler in GPU Pro 3
  float depth(float r, float mu, float H) {
    float c = sqrt(1.5707963 * r / H), here = exp(-(r - R) / H);
    if (mu >= 0.0) return H * here * c / ((c - 1.0) * mu + 1.0);
    float lowest = r * sqrt(1.0 - mu * mu);      // the ray goes down first, to here
    return H * (2.0 * exp(min(40.0, (R - lowest) / H)) * sqrt(1.5707963 * lowest / H) - here * c / (1.0 - (c - 1.0) * mu));
  }

  /** The length of the same ray inside a ball of radius a. */
  float within(float a, float r, float mu) {
    float q = a * a - r * r * (1.0 - mu * mu);
    if (q <= 0.0) return 0.0;
    return max(0.0, sqrt(q) - r * mu) - max(0.0, -sqrt(q) - r * mu);
  }

  void main() {
    // The layers, all drawn thicker than they are by the same amount. Thicker air curves less around
    // the globe, so the light of a low sun would lose too little on its way: dense makes up for that
    float airHigh = 8.0 * KM * uThick, hazeHigh = 3.0 * KM * uThick, ozoneFrom = R + 17.0 * KM * uThick, ozoneTo = R + 35.0 * KM * uThick;
    float top = R + 6.0 * airHigh, dense = sqrt(uThick);

    vec3 o = cameraPosition, d = normalize(vPosition - o);
    float b = dot(o, d), c = dot(o, o), reach = b * b - c + top * top, land = b * b - c + R * R;
    if (reach <= 0.0) discard;
    reach = sqrt(reach);
    bool isGround = land > 0.0 && b < 0.0;      // the ground is behind
    float t0 = max(0.0, -b - reach), t1 = isGround ? -b - sqrt(land) : -b + reach;

    // The season and the time of day where the ray is lowest. Evening: the sun is in the west
    vec3 place = normalize(o + d * (isGround ? t1 : max(t0, -b)));
    vec3 east = cross(vec3(0.0, 1.0, 0.0), place), level = uSun - place * dot(place, uSun);
    float evening = -dot(level, east) / max(length(level) * length(east), 0.0001);
    float summer = clamp(3.6 * place.y * uSun.y, -1.0, 1.0);      // 1 from 45 degrees at midsummer, 0 in the tropics
    float haze = uHaze * exp(uDifference * (0.5 * summer + 0.25 * evening));

    vec3 air = AIR / airHigh, dust = HAZE * haze / hazeHigh, ozone = OZONE / (ozoneTo - ozoneFrom);
    float towards = dot(d, uSun), both = 1.0 + towards * towards;
    float airGlow = 0.0597 * both;                                                    // the same all around, a little more towards and away from the sun
    float hazeGlow = 0.1194 * 0.51 * both / (2.49 * pow(1.49 - 1.4 * towards, 1.5));      // mostly towards it

    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 sum = vec3(0.0), lost = vec3(0.0);
    float moonlit = 0.0;
    for (int i = 0; i < STEPS; i++) {
      // More steps where the air is dense: near the ground, or where the ray passes lowest
      float u = (float(i) + 0.35 + 0.3 * grain) / float(STEPS), t, dt;
      if (isGround) { float v = 1.0 - u; t = t1 - (t1 - t0) * v * v; dt = 2.0 * v * (t1 - t0) / float(STEPS); }
      else { float v = 2.0 * u - 1.0; t = -b + reach * v * abs(v); dt = 4.0 * reach * abs(v) / float(STEPS); }
      if (t < t0) continue;

      vec3 p = o + d * t;
      float r = length(p), mu = dot(p, uSun) / r, up = r - R;
      float airHere = exp(-up / airHigh), hazeHere = exp(-up / hazeHigh);
      float edge = 2.0 * KM * uThick, ozoneHere = smoothstep(ozoneFrom - edge, ozoneFrom + edge, r) * (1.0 - smoothstep(ozoneTo - edge, ozoneTo + edge, r));

      vec3 thick = (air * airHere + dust * hazeHere + ozone * ozoneHere) * dt;
      vec3 seen = exp(-lost - 0.5 * thick);      // what reaches the eye from here
      lost += thick;

      // Sunlight on its way here, unless the globe is in the way
      float lit = mu >= 0.0 ? 1.0 : smoothstep(R - 0.3 * airHigh, R + 0.3 * airHigh, r * sqrt(1.0 - mu * mu));
      if (lit > 0.0) {
        vec3 sunlight = exp(-dense * (air * depth(r, mu, airHigh) + dust * depth(r, mu, hazeHigh) + ozone * (within(ozoneTo, r, mu) - within(ozoneFrom, r, mu)))) * lit;
        sum += seen * sunlight * (air * airHere * airGlow + 0.9 * dust * hazeHere * hazeGlow) * dt;
      }
      // After sunset the air is still lit from above, by the blue that the air higher up has scattered
      if (mu < 0.2) {
        float above = r + 3.0 * airHigh, litAbove = mu >= 0.0 ? 1.0 : smoothstep(R - 0.3 * airHigh, R + 0.3 * airHigh, above * sqrt(1.0 - mu * mu));
        if (litAbove > 0.0) {
          vec3 skylight = exp(-dense * (air * depth(above, mu, airHigh) + ozone * (within(ozoneTo, above, mu) - within(ozoneFrom, above, mu)))) * litAbove * smoothstep(0.2, 0.0, mu);
          sum += seen * skylight * (AIR / AIR.b) * 0.6 * air * airHere * 0.0796 * dt;
        }
      }
      if (uMoonlight > 0.0) moonlit += seen.b * airHere * dt * smoothstep(-0.05, 0.35, dot(p, uMoon) / r);
    }

    // Looking straight down there is little of it, or the ground would turn blue
    if (isGround) sum *= mix(1.0, uVeil, smoothstep(0.0, 0.2, -dot(d, place)));

    // From light to what the screen shows: as bright as it adds up to, in the hue the eye would give it
    // The eye gets used to the dusk, and so does this: where the sun is low, what light there is counts for more
    vec3 light = 20.0 * uStrength * sum * (1.0 + uDusk * smoothstep(0.0, -0.2, dot(place, uSun)));
    vec3 hue = pow(light / max(max(light.r, max(light.g, light.b)), 0.000001), vec3(1.0 / 2.2));
    vec3 colour = hue * (1.0 - exp(-dot(light, vec3(0.3, 0.59, 0.11)) / max(dot(hue, vec3(0.3, 0.59, 0.11)), 0.0001)));
    colour = 1.0 - (1.0 - colour) * exp(-vec3(0.055, 0.075, 0.115) * uMoonlight * moonlit * 1.9 * 0.02 / airHigh);
    colour = mix(vec3(dot(colour, vec3(0.3, 0.59, 0.11))), colour, mix(0.3, 1.0, uCloseness));
    colour *= mix(0.3, 1.0, uCloseness) * uOpacity;
    vec3 n = fract(vec3(gl_FragCoord.xyx) * vec3(0.1031, 0.1030, 0.0973));
    n += dot(n, n.yxz + 33.33);
    gl_FragColor = vec4(max(colour + (fract((n.xxy + n.yxx) * n.zyx) - 0.5) / 255.0, 0.0), 1.0);
  }
`

/**
 * Set uSun and uMoon to where they are, uMoonlight to how much light the moon gives (0 to 1), uCloseness to 0 for the whole globe and 1 beside the plane, and uOpacity to 0 for no air.
 * @param {number} [steps] - how many places along each line of sight are worked out: fewer for phones
 */
export function createAir(steps = 16) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uSun: { value: new THREE.Vector3(1, 0, 0) }, uMoon: { value: new THREE.Vector3(-1, 0, 0) }, uMoonlight: { value: 0 }, uOpacity: { value: 0 }, uCloseness: { value: 0 },
      uThick: { value: 2 }, uStrength: { value: 1 }, uHaze: { value: 1 }, uDifference: { value: 1 }, uVeil: { value: 0.25 }, uDusk: { value: 8 },
    },
    vertexShader: 'varying vec3 vPosition; void main() { vPosition = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: fragment(steps),
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2 + AIR_TOP * 1.02, 128, 96), material)
  mesh.renderOrder = -1.5      // over the globe's shading, under the aurora
  mesh.frustumCulled = false
  return mesh
}
