import { DateTime } from 'luxon'
import tzlookup from 'tz-lookup'

/** 478 -> "7h 58m" */
export function formatMinutes(minutes) {
  const whole = Math.round(minutes)
  return `${Math.floor(whole / 60)}h ${whole % 60}m`
}

/** 478 -> "07h58m": always as wide, for lists */
export function formatMinutesInList(minutes) {
  return formatMinutes(minutes).split(' ').map(part => part.padStart(3, '0')).join('')
}

const timezones = new WeakMap()      // by airport. During playback they are asked for many times a second

export function getAirportTimezone(airport) {
  let timezone = timezones.get(airport)
  if (timezone) return timezone
  try {
    timezone = tzlookup(airport.lat, airport.lon)
  } catch {
    const offset = Math.round(airport.lon / 15)
    timezone = `UTC${offset >= 0 ? '+' : ''}${offset}`
  }
  timezones.set(airport, timezone)
  return timezone
}

const abbreviations = new Map()      // finding one takes longer than everything else in the panel

/** "PST", "GMT+1". It depends on the date, because of daylight saving time. */
export function getTimezoneAbbreviation(airport, date) {
  const local = DateTime.fromJSDate(date, { zone: getAirportTimezone(airport) })
  const key = `${local.zoneName} ${local.offset}`
  if (!abbreviations.has(key)) abbreviations.set(key, local.toFormat('ZZZZ'))
  return abbreviations.get(key)
}

/** What the clock and the calendar of an airport show at a moment. */
export function clockAt(airport, date) {
  const local = DateTime.fromJSDate(date, { zone: getAirportTimezone(airport) })
  return { time: local.toFormat('HH:mm'), day: local.toFormat('MMM d'), zone: getTimezoneAbbreviation(airport, date) }
}
