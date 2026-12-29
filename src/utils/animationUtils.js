/**
 * Animate a value from start to target over 400 ms (or another duration) with ease-out.
 * Calls onUpdate each frame with the current value, and onComplete when done.
 * 
 * @param {number} from - Starting value
 * @param {number} to - Target value
 * @param {function} onUpdate - Called each frame with current value
 * @param {function} [onComplete] - Called when animation finishes
 * @param {number} [duration] - Milliseconds
 * @returns {object} Controller with cancel() method
 */
export function animateValue(from, to, onUpdate, onComplete, duration = 400) {
  const startTime = performance.now()
  let cancelled = false

  const animate = (now) => {
    if (cancelled) return

    const elapsed = Math.max(0, now - startTime)  // a frame's clock can start just before startTime
    const t = Math.min(elapsed / duration, 1)
    const easeT = t * (2 - t) // Ease out

    const value = from + (to - from) * easeT
    onUpdate(value)

    if (t < 1) {
      requestAnimationFrame(animate)
    } else {
      if (onComplete) onComplete()
    }
  }

  requestAnimationFrame(animate)

  return {
    cancel: () => { cancelled = true }
  }
}

/** From 0 to 1 over this many milliseconds, slowing down at the end. Returns a controller with cancel(). */
export function animateOver(duration, onUpdate) {
  return animateValue(0, 1, onUpdate, undefined, duration)
}
