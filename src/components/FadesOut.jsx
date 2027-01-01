import { useEffect, useState } from 'react'

const FADE_OUT_MS = 160      // as cascadeOut in App.css

/**
 * What appears with cascadeIn goes with cascadeOut: once it is taken out of here it stays for a moment as it
 * was, to fade. Meanwhile it takes no room and can't be used. The stylesheet says what fades: glass doesn't
 * blur what is behind it while its parent is fading, so that is each piece of glass and not all of it.
 */
export default function FadesOut({ children }) {
  const isThere = !!children
  const [last, setLast] = useState(children)
  if (isThere && children !== last) setLast(children)

  useEffect(() => {
    if (isThere) return
    const timer = setTimeout(() => setLast(null), FADE_OUT_MS)
    return () => clearTimeout(timer)
  }, [isThere])

  return <div className={isThere ? 'fades-out' : 'fades-out leaving'} inert={!isThere}>{children || last}</div>
}
