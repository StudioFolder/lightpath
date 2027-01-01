import { useState, useEffect } from 'react'
import { DateTime } from 'luxon'
import { captureFlightImage, preloadLogo } from '../utils/captureUtils'
import { generateShareCard } from '../utils/cardGenerator'
import { shareImage } from '../utils/shareUtils'
import { getAirportTimezone, getTimezoneAbbreviation } from '../utils/times'

/** The flight as a picture. Hidden for now (.share-button in App.css); the link is shared by ShareLink.jsx */
export default function ShareButton({
  rendererRef,
  sceneRef,
  flightResults,
  isPanelCollapsed,
  isBWMode,
  isPlaying,
}) {
  const [isCapturing, setIsCapturing] = useState(false)

  useEffect(() => {
    preloadLogo(true)
    preloadLogo(false)
  }, [])

  if (!isPanelCollapsed) return null

  const handleClick = async () => {
    if (isCapturing) return
    if (!rendererRef.current || !sceneRef.current || !flightResults) return

    setIsCapturing(true)
    const { from, to, leaves } = flightResults.route      // not from the search panel, which can be empty again

    try {
      // Capture the globe render (returns a canvas, not a blob)
      const [globeCanvas] = await Promise.all([
        captureFlightImage(
          rendererRef.current,
          sceneRef.current,
          {
            departure: from,
            arrival: to,
            distance: flightResults.distance,
          }
        ),
        new Promise(r => setTimeout(r, 300)),
      ])

      const departureTime = new Date(leaves), arrivalTime = new Date(leaves + flightResults.minutes * 60_000)
      const shown = (airport, date) => DateTime.fromJSDate(date, { zone: getAirportTimezone(airport) }).toFormat('dd.MM HH:mm')

      // Generate the branded share card
      const blob = await generateShareCard(globeCanvas, {
        departureCode: from.code,
        arrivalCode: to.code,
        departureCity: from.city,
        arrivalCity: to.city,
        departureCountry: from.country,
        arrivalCountry: to.country,
        distance: flightResults.distance,
        minutes: flightResults.minutes,
        daylight: flightResults.daylight,
        darkness: flightResults.darkness,
        departureDateTime: shown(from, departureTime),
        departureTZ: getTimezoneAbbreviation(from, departureTime),
        arrivalDateTime: shown(to, arrivalTime),
        arrivalTZ: getTimezoneAbbreviation(to, arrivalTime),
      }, isBWMode)

      const filename = `lightpath-${from.code}-${to.code}-${departureTime.toISOString().split('T')[0]}.png`

      await shareImage(blob, filename)
    } catch (err) {
      console.error('Capture/share failed:', err)
    } finally {
      setIsCapturing(false)
    }
  }

  return (
    <div
      className="share-actions"
      style={{ opacity: isPlaying ? 0 : 1, pointerEvents: isPlaying ? 'none' : 'all', transition: 'opacity 0.3s ease' }}
    >
      <button
        className={`share-button ${isCapturing ? 'capturing' : ''}`}
        onClick={handleClick}
        disabled={isCapturing}
        aria-label="Share flight image"
      >
        <img
          src={isBWMode ? '/capture-icon-bw.svg' : '/capture-icon.svg'}
          alt="Share"
          className="share-icon"
        />
      </button>
    </div>
  )
}
