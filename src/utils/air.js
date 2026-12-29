import * as THREE from 'three'

// The glow of the air around the globe: a thin layer lit by the sun, pale blue by day, warm where
// the sun is on the horizon, violet after it, nothing at night. Its colours are close to those of
// the flight paths, so with the whole globe in view it is faint and nearly grey: there the path has
// to stand out. Beside the plane it has all its strength.
const AIR_TOP = 0.11
const FROM_AFAR = { strength: 0.3, saturation: 0.3 }
const AIR_FRAGMENT = `
  precision highp float;
  uniform vec3 uSun; uniform vec3 uMoon; uniform float uMoonlight; uniform float uOpacity; uniform float uCloseness;
  varying vec3 vPosition;
  const int STEPS = 12;
  vec3 airColour(float angle) {
    vec3 c = mix(vec3(0.42, 0.62, 1.0), vec3(0.80, 0.86, 0.95), smoothstep(55.0, 84.0, angle));
    c = mix(c, vec3(1.0, 0.78, 0.42), smoothstep(82.0, 89.0, angle));
    c = mix(c, vec3(1.0, 0.42, 0.12), smoothstep(88.0, 93.0, angle));
    c = mix(c, vec3(0.62, 0.10, 0.20), smoothstep(92.0, 98.0, angle));
    c = mix(c, vec3(0.16, 0.06, 0.34), smoothstep(97.0, 103.0, angle));
    return mix(c, vec3(0.012, 0.018, 0.05), smoothstep(102.0, 111.0, angle));
  }
  void main() {
    vec3 o = cameraPosition, d = normalize(vPosition - o);
    float b = dot(o, d), h = b * b - dot(o, o), top = 2.0 + ${AIR_TOP}, q = h + top * top;
    if (q <= 0.0) discard;
    float t0 = max(0.0, -b - sqrt(q)), t1 = -b + sqrt(q);
    if (h + 4.0 > 0.0) t1 = -b - sqrt(h + 4.0);      // the ground is behind
    float dt = (t1 - t0) / float(STEPS), grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 sum = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      vec3 p = o + d * (t0 + dt * (float(i) + 0.35 + 0.3 * grain));
      float up = length(p) - 2.0, angle = degrees(acos(clamp(dot(p, uSun) / (2.0 + up), -1.0, 1.0)));
      vec3 light = airColour(angle - 60.0 * up);      // higher air sees the sun for longer
      if (uMoonlight > 0.0) light += vec3(0.055, 0.075, 0.115) * uMoonlight * smoothstep(-0.05, 0.35, dot(p, uMoon) / (2.0 + up));
      sum += light * exp(-up / 0.020) * dt;
    }
    vec3 colour = 1.0 - exp(-1.9 * sum);
    colour = mix(vec3(dot(colour, vec3(0.3, 0.59, 0.11))), colour, mix(${FROM_AFAR.saturation.toFixed(2)}, 1.0, uCloseness));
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
