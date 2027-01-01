// Once a flight has been flown its path can be explored. Around the place that is pointed at, the line glows as
// it does behind the plane. Farther away it gets darker, with the moon's line and the aurora's strokes.

/** For the shaders of all three: spotlight() is 1 at that place and 0 far from it, dimmed() how much is left of everything. */
export const SPOTLIGHT = `
  uniform float uFocus; uniform float uLit; uniform float uSpread;
  float spotlight(float along) { float away = (along - uFocus) / uSpread; return exp(-away * away); }
  float dimmed(float along) { return mix(1.0, mix(0.3, 1.0, spotlight(along)), uLit); }
`

/** The uniforms, one set for each flight. */
export const createSpotlight = () => ({ uFocus: { value: 0 }, uLit: { value: 0 }, uSpread: { value: 0.1 } })
