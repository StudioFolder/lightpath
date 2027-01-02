/**
 * Parts of a panel that change place or size do so at once in the layout. glide() lets them be seen
 * moving there from where they were. Only transforms and opacity, so it stays smooth while the globe
 * is being drawn.
 */

const DURATION = 450
const FADE_OUT = 160, FADE_IN = 340
const BELOW = 'translateY(6px)', BELOW_LARGE = 'translateY(10px)'  // where things rise from as they appear, as with cascadeIn in App.css
const EASING = 'cubic-bezier(0.4, 0, 0.2, 1)'  // as the panel's own, when it opens and closes

const isMotionReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** How far down an element is in its panel, whatever animation it is in. */
function topIn(panel, element) {
  let top = 0
  for (let part = element; part && part !== panel; part = part.offsetParent) top += part.offsetTop
  return top
}

/** How far down the middle of these elements is in their panel, and how large their text is. */
export function placesOf(elements, panel) {
  return new Map([...elements].map(element => [element, {
    middle: topIn(panel, element) + element.offsetHeight / 2,
    textSize: parseFloat(getComputedStyle(element.querySelector('input') ?? element).fontSize),
  }]))
}

/**
 * From the places they had to those they have now. Text that changes size isn't stretched: it fades
 * out as it was and appears again as it is now. What wasn't there before fades in.
 *
 * @param {Map<Element, object>} before - placesOf() them, before the layout changed
 * @param {Map<Element, object>} now
 */
export function glide(before, now) {
  for (const [element, { middle, textSize }] of now) {
    const was = before.get(element)
    if (was?.middle === middle && was.textSize === textSize) continue
    // Without its entrance from the stylesheet, which would start it from nothing
    element.getAnimations().forEach(animation => animation.cancel())
    if (isMotionReduced()) continue

    if (!was) {
      element.animate([{ opacity: 0, transform: BELOW }, {}], { duration: 300, delay: DURATION - 300, easing: 'ease', fill: 'backwards' })
    } else if (was.textSize === textSize) {
      glideFrom(element, was.middle - middle)
    } else {
      const asItWas = `translateY(${was.middle - middle}px) scale(${was.textSize / textSize})`
      const turn = FADE_OUT / (FADE_OUT + FADE_IN)
      element.animate([
        { opacity: 1, transform: asItWas, easing: 'ease-out' },
        { opacity: 0, transform: asItWas, offset: turn },
        { opacity: 0, transform: BELOW_LARGE, offset: turn, easing: 'ease' },
        { opacity: 1, transform: 'none' },
      ], FADE_OUT + FADE_IN)
    }
  }
}

/** From this many pixels further down, or up. */
export function glideFrom(element, offset) {
  if (isMotionReduced()) return
  element.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], { duration: DURATION, easing: EASING })
}
