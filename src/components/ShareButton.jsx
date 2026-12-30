import { useState, useEffect } from 'react'
import { DateTime } from 'luxon'
import { captureFlightImage, preloadLogo } from '../utils/captureUtils'
import { generateShareCard } from '../utils/cardGenerator'
import { shareImage } from '../utils/shareUtils'

/** The flight as a picture. Hidden for now (.share-button in App.css); the link is shared by ShareLink.jsx */
export default function ShareButton({
  rendererRef,
  sceneRef,
  departureAirport,
  arrivalAirport,
  departureCode,
  arrivalCode,
  departureTime,
  flightResults,
  isPanelCollapsed,
  isBWMode,
  isPlaying,
  getTimezoneAbbreviation,
  getAirportTimezone,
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

    try {
      // Capture the globe render (returns a canvas, not a blob)
      const [globeCanvas] = await Promise.all([
        captureFlightImage(
          rendererRef.current,
          sceneRef.current,
          {
            departure: departureAirport,
            arrival: arrivalAirport,
            distance: flightResults.distance,
          }
        ),
        new Promise(r => setTimeout(r, 300)),
      ])

      // Calculate arrival time (departure + duration)
      const flightDurationMs = (flightResults.durationHours * 60 + flightResults.durationMins) * 60 * 1000
      const arrivalTime = new Date(departureTime.getTime() + flightDurationMs)

      // Format departure date/time in local timezone
      const depTZ = getAirportTimezone(departureAirport)
      const depDT = DateTime.fromJSDate(departureTime, { zone: depTZ })
      const depDateTimeStr = depDT.toFormat('dd.MM HH:mm')
      const depTZStr = getTimezoneAbbreviation(departureAirport, departureTime)

      // Format arrival date/time in local timezone
      const arrTZ = getAirportTimezone(arrivalAirport)
      const arrDT = DateTime.fromJSDate(arrivalTime, { zone: arrTZ })
      const arrDateTimeStr = arrDT.toFormat('dd.MM HH:mm')
      const arrTZStr = getTimezoneAbbreviation(arrivalAirport, arrivalTime)

      // Generate the branded share card
      const blob = await generateShareCard(globeCanvas, {
        departureCode,
        arrivalCode,
        departureCity: departureAirport.city,
        arrivalCity: arrivalAirport.city,
        departureCountry: departureAirport.country,
        arrivalCountry: arrivalAirport.country,
        distance: flightResults.distance,
        durationHours: flightResults.durationHours,
        durationMins: flightResults.durationMins,
        daylightHours: flightResults.daylightHours,
        daylightMins: flightResults.daylightMins,
        darknessHours: flightResults.darknessHours,
        darknessMins: flightResults.darknessMins,
        departureDateTime: depDateTimeStr,
        departureTZ: depTZStr,
        arrivalDateTime: arrDateTimeStr,
        arrivalTZ: arrTZStr,
      }, isBWMode)

      const dateStr = departureTime
        ? departureTime.toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0]
      const filename = `lightpath-${departureCode}-${arrivalCode}-${dateStr}.png`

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
