import { useEffect, useRef, useState } from 'react'

const ANSWER_MS = 2000

const copy = async (text) => {
  try {
    await navigator.clipboard.writeText(text)
  } catch {      // not allowed, or not a secure page
    const field = document.createElement('textarea')
    field.value = text
    document.body.appendChild(field)
    field.select()
    document.execCommand('copy')
    field.remove()
  }
}

/**
 * Shares the link of what is on the globe: with the system's own menu on touch screens, by copying
 * it on computers, where the text itself says that it's done.
 *
 * @param {string} [path] - of the page to share, this one if left out
 * @param {string} title - for the message, on systems that use one
 * @param {string} label - what the text says
 */
export default function ShareLink({ path, title, label, className = '' }) {
  const [isCopied, setIsCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const share = async (e) => {
    if (e.detail > 0) e.currentTarget.blur()      // after a click, the space bar goes back to playing the flight
    const url = new URL(path ?? window.location.pathname, window.location.origin).href
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title, url })
        return
      } catch (error) {
        if (error.name === 'AbortError') return      // closed without sharing
      }
    }
    await copy(url)
    setIsCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setIsCopied(false), ANSWER_MS)
  }

  return (
    <button type="button" className={`share-link ${isCopied ? 'copied' : ''} ${className}`} data-umami-event="Share" onClick={share}>
      <span className="share-link-label">{label}</span>
      <span className="share-link-answer" role="status">{isCopied ? 'Link copied' : ''}</span>
    </button>
  )
}
