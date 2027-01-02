// Mountains with real light, for when the camera is close to the ground: each slope is lit by how
// it faces the sun, and a mountain that stands between a point and the sun puts it in the shade.
// Heights are exaggerated, or they would hardly show. At night the moon takes over from the sun. It takes the place of the simpler relief of
// the globe seen from afar as uRelief goes from 0 to 1.

// The height map (scripts/build-relief.py) holds the square root of the height, up to TOP metres:
// low ground has the finest steps there, which is what lets it be drawn steeper than it is. Plains
// and low hills are LOWLANDS times steeper than the mountains; that fades out with height, and by
// about three times FADES metres the ground is drawn as before. Mountains keep their slopes; they
// only stand a little higher over the plains, by their feet.
const TOP = 8000
const LOWLANDS = 2.5, FADES = 500
const WHITE_BEFORE = 6380      // metres: what white stood for on the map before this one. Everything else here is still in that measure

/** For the globe's shader: heightOf(what the map holds) is the height as it is drawn, where 1 is 6,380 m on a mountain. */
export const HEIGHT_OF = `
float heightOf(float held) {
  float metres = held * held * ${TOP}.0;
  return (metres + ${((LOWLANDS - 1) * FADES).toFixed(1)} * (1.0 - exp(-metres / ${FADES}.0))) / ${WHITE_BEFORE}.0;
}
`
const TALLEST = (TOP + (LOWLANDS - 1) * FADES) / WHITE_BEFORE

const EXAGGERATION = 9.71
const HIGHEST = WHITE_BEFORE / 1000 / 6371 * 2 * EXAGGERATION      // heightOf() of 1, in the units of the scene (the globe's radius is 2)

const reliefFunctions = (steps) => `
uniform float uRelief; uniform vec3 uReliefSun; uniform vec3 uReliefMoon; uniform float uMoonlight;
varying vec3 vPlace;
float reliefShade = 1.0, moonShade = 1.0;

float heightAt(vec2 uv, float lod) { return heightOf(textureLod(elevationMap, uv, lod).r) * ${HIGHEST.toFixed(5)}; }

// The way the ground faces; also works out the two shades, from 0 to 1 in full sun and full moonlight. sea is 1 where there is no land
vec3 reliefNormal(vec2 uv, float sea) {
  vec3 n = normalize(vPlace), east = normalize(vec3(n.z, 0.0, -n.x)), north = cross(n, east);
  vec2 toUv = vec2(0.0795775 / max(length(n.xz), 0.05), 0.1591549);      // from distances on the ground to the map
  float texel = 6.2831853 / float(textureSize(elevationMap, 0).y);
  float pixel = sqrt(length(dFdx(vPlace)) * length(dFdy(vPlace)));
  float lod = max(0.0, log2(pixel / texel));
  float d = texel * exp2(lod);

  vec2 e = vec2(d * toUv.x, 0.0), o = vec2(0.0, d * toUv.y);
  float se = heightAt(uv + e - o, lod), sw = heightAt(uv - e - o, lod), ne = heightAt(uv + e + o, lod), nw = heightAt(uv - e + o, lod);
  vec2 slope = vec2(ne + se - nw - sw + 2.0 * (heightAt(uv + e, lod) - heightAt(uv - e, lod)),
                    ne + nw - se - sw + 2.0 * (heightAt(uv + o, lod) - heightAt(uv - o, lod))) / (8.0 * d);

  bool isMoonlit = uMoonlight > 0.0 && dot(n, uReliefSun) < -0.1;      // the sun is well down: no mountain is in it
  vec3 source = isMoonlit ? uReliefMoon : uReliefSun;
  float up = dot(n, source), rise = up / max(sqrt(1.0 - up * up), 0.001);
  vec3 along = normalize(source - n * up);
  vec2 towardsSun = vec2(dot(along, east), dot(along, north)) * toUv;
  float ground = heightAt(uv, lod) + 0.0002, reach = min(${(HIGHEST * TALLEST).toFixed(5)} / max(rise, 0.04), 0.12);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  // No need to look for mountains with the light well below the horizon, where the globe is in the way
  // (only the highest summits stand out), nor for the moon's shade on the sea, where it isn't drawn
  float blocked = up < -0.24 && ground < 0.0175 || isMoonlit && sea > 0.999 ? 1.0 : 0.0;
  for (int i = 0; i < ${steps} && blocked < 1.0; i++) {
    float s = reach * pow((float(i) + 0.4 + 0.6 * grain) / ${steps}.0, 1.7);
    float ray = ground + s * rise + 0.25 * s * s;      // the globe curves away under it
    float h = heightAt(uv + towardsSun * s, lod + log2(1.0 + s * 6.0 / texel / 24.0));
    blocked = max(blocked, (h - ray) / (0.0004 + 0.05 * s));      // softer further from the mountain
  }
  float open = 1.0 - smoothstep(0.0, 1.0, blocked);
  reliefShade = isMoonlit ? 0.0 : open;
  moonShade = isMoonlit ? open : 0.0;
  return normalize(n - east * slope.x - north * slope.y);
}
`

/**
 * Adds the relief to the globe's material. Call it from onBeforeCompile, after the shader has been
 * given its elevationMap and HEIGHT_OF.
 * @param {object} shader
 * @param {{ uRelief: { value: number }, uReliefSun: { value: THREE.Vector3 }, uReliefMoon: { value: THREE.Vector3 }, uMoonlight: { value: number } }} uniforms
 * @param {number} steps - how carefully to look for mountains towards the light
 */
export function addRelief(shader, uniforms, steps) {
  Object.assign(shader.uniforms, uniforms)
  const change = (part, from, to) => { shader[part] = shader[part].replace(from, to) }
  change('vertexShader', 'void main() {', 'varying vec3 vPlace;\nvoid main() {\n  vPlace = position;')
  change('fragmentShader', 'void main() {', `${reliefFunctions(steps)}\nvoid main() {`)
  change('fragmentShader', '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uRelief > 0.0) normal = normalize(mix(normal, normalize((viewMatrix * vec4(reliefNormal(vMapUv, oceanFactor), 0.0)).xyz), uRelief));`)
  change('fragmentShader', '#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.directDiffuse *= mix(1.0, 1.15 * reliefShade, uRelief);
reflectedLight.directSpecular *= mix(1.0, reliefShade, uRelief);
reflectedLight.indirectDiffuse *= mix(1.0, mix(0.5, 1.0, reliefShade), uRelief);      // in the shade the sky gives less light too
if (uMoonlight > 0.0) {
  // The moon leaves the colours of the night as they are, on flat land and on the sea. It only
  // shows on the slopes that face it
  vec3 moon = normalize((viewMatrix * vec4(uReliefMoon, 0.0)).xyz), ground = normalize(vPlace);
  float night = smoothstep(-0.1, -0.24, dot(ground, uReliefSun)), shade = mix(1.0, moonShade, uRelief);
  float slope = shade * (max(0.0, dot(normal, moon)) - max(0.0, dot(ground, uReliefMoon)));
  reflectedLight.directDiffuse += diffuseColor.rgb * 0.45 * max(0.0, slope - 0.06) * (1.0 - oceanFactor) * night * uMoonlight;
}`)
}
