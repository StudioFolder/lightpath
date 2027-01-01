import { useRef } from 'react'

// The drawing is 400 x 80. The knob goes from START to END, a little inside the ends of the line
const LINE = 'M 0 65 Q 200 15, 400 65'
const START = 25, END = 375, KNOB = 9
const heightAt = (x) => 65 - x / 4 + x * x / 1600      // of the line

const STEPS = { ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1, Home: -1, End: 1 }

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

/**
 * The flight as a curved line, with a knob to move along it: by mouse, by finger, or with the arrow keys.
 *
 * @param {number} progress - 0 at take-off, 1 at landing
 * @param {string} text - where that is, for screen readers
 * @param {(progress: number) => void} onChange
 * @param {(isHeld: boolean) => void} onHold
 */
export default function PathSlider({ progress, text, onChange, onHold }) {
  const x = START + progress * (END - START)
  const gripRef = useRef(0)      // how far from the knob's centre it was taken

  // The drawing can be narrower than its box, so the browser has to say where in it the pointer is
  const pointerX = ({ currentTarget, clientX, clientY }) => new DOMPoint(clientX, clientY).matrixTransform(currentTarget.getScreenCTM().inverse()).x
  const moveTo = (place) => onChange(clamp((place - START) / (END - START), 0, 1))

  return (
    <svg
      className="path-slider"
      viewBox="0 0 400 80"
      role="slider"
      tabIndex={0}
      aria-label="Place along the flight"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      aria-valuetext={text}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const place = pointerX(e)
        gripRef.current = Math.abs(place - x) <= KNOB ? place - x : 0
        onHold(true)
        moveTo(place - gripRef.current)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) moveTo(pointerX(e) - gripRef.current)
      }}
      onLostPointerCapture={() => onHold(false)}
      onKeyDown={(e) => {
        const step = STEPS[e.key]
        if (!step || e.metaKey || e.ctrlKey || e.altKey) return
        e.preventDefault()
        onChange(clamp(progress + step, 0, 1))
      }}
    >
      <defs>
        <linearGradient id="path-slider-fade">
          <stop offset="0%" stopOpacity="0.1" stopColor="white" />
          <stop offset="15%" stopColor="white" />
          <stop offset="85%" stopColor="white" />
          <stop offset="100%" stopOpacity="0.1" stopColor="white" />
        </linearGradient>
      </defs>
      <path className="path-slider-line" d={LINE} stroke="url(#path-slider-fade)" />
      <circle className="path-slider-knob" cx={x} cy={heightAt(x)} r={KNOB} />
    </svg>
  )
}
