import { useEffect, useState } from 'react'

const WORD_MS = 2000

const wordNow = () => Math.floor(Date.now() / WORD_MS)

/**
 * What can be typed in an empty field, one word at a time. It goes by the clock, so that two fields
 * beside each other always show the same word, and only these words are drawn again when it changes.
 *
 * @param {string[]} words
 */
export default function PlaceholderCarousel({ words }) {
  const [turn, setTurn] = useState(wordNow)

  useEffect(() => {
    let timer
    const waitForNext = () => {
      timer = setTimeout(() => {
        setTurn(wordNow())
        waitForNext()
      }, WORD_MS - Date.now() % WORD_MS)
    }
    waitForNext()
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="placeholder-carousel">
      <div className="carousel-words">
        {words.map((word, i) => (
          <span key={word} className={`carousel-word ${i === turn % words.length ? 'active' : ''}`}>
            {word}
          </span>
        ))}
      </div>
    </div>
  )
}
