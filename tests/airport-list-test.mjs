/**
 * The list of airports: that it still makes sense after build-airports.js has read a newer one from
 * OurAirports, which anyone can edit. Run with:
 *   node tests/airport-list-test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }      // for the labels of the opening flights
globalThis.Image = class {}
const { FLIGHTS } = await import('../src/utils/openingFlight.js')

const airports = JSON.parse(fs.readFileSync(new URL('../public/airports.json', import.meta.url)))
const byCode = new Map(airports.map(airport => [airport.iata, airport]))
const check = (name, test) => { test(); console.log(`  ok    ${name}`) }
const none = (list, text = ({ iata, name }) => `${iata} ${name}`) => assert.deepEqual(list.map(text), [])

// The busiest airports of 2026, from the flights that were seen, and where they are
const BUSIEST = {
  ORD: [42.0, -87.9], ATL: [33.6, -84.4], DEN: [39.9, -104.7], DFW: [32.9, -97.0], IST: [41.3, 28.7], HND: [35.5, 139.8],
  LHR: [51.5, -0.5], CDG: [49.0, 2.6], CLT: [35.2, -80.9], AMS: [52.3, 4.8], ICN: [37.5, 126.5], DEL: [28.6, 77.1],
  FRA: [50.0, 8.6], JFK: [40.6, -73.8], PEK: [40.1, 116.6], MAD: [40.5, -3.6], IAH: [30.0, -95.3], KUL: [2.7, 101.7],
  LAX: [33.9, -118.4], MIA: [25.8, -80.3], PHX: [33.4, -112.0], HKG: [22.3, 113.9], BKK: [13.7, 100.7], PVG: [31.1, 121.8],
  BOS: [42.4, -71.0], SFO: [37.6, -122.4], YYZ: [43.7, -79.6], SIN: [1.4, 104.0], MCO: [28.4, -81.3], SEA: [47.4, -122.3],
  SZX: [22.6, 113.8], BCN: [41.3, 2.1], LAS: [36.1, -115.2], DXB: [25.2, 55.4], EWR: [40.7, -74.2], PKX: [39.5, 116.4],
  LGA: [40.8, -73.9], FCO: [41.8, 12.3], BOG: [4.7, -74.1], BOM: [19.1, 72.9], CGK: [-6.1, 106.7], MSP: [44.9, -93.2],
  MUC: [48.4, 11.8], PHL: [39.9, -75.2], CAN: [23.4, 113.3], SYD: [-33.9, 151.2], MEX: [19.4, -99.1], DTW: [42.2, -83.4],
  GRU: [-23.4, -46.5], DCA: [38.9, -77.0], MNL: [14.5, 121.0], TPE: [25.1, 121.2], BNA: [36.1, -86.7], CPH: [55.6, 12.7],
  LGW: [51.1, -0.2], DUB: [53.4, -6.3], BLR: [13.2, 77.7], SAW: [40.9, 29.3], NRT: [35.8, 140.4], IAD: [38.9, -77.5],
}

check('no code twice, and none that is not a code', () => {
  assert.equal(byCode.size, airports.length)
  none(airports.filter(({ iata, icao }) => !/^[A-Z]{3}$/.test(iata) || icao && !/^[A-Z0-9]{4}$/.test(icao)))
  const icao = airports.map(({ icao }) => icao).filter(Boolean)
  none(airports.filter((airport, i) => airport.icao && icao.indexOf(airport.icao) !== icao.lastIndexOf(airport.icao)))
  const inUse = new Set([...byCode.keys(), ...icao])
  none(airports.filter(({ former = [] }) => former.some(code => inUse.has(code))))
})

check('each has a name, a city, a country and a place', () => {
  none(airports.filter(({ name, municipality, country, iso }) => [name, municipality, country, iso].some(text => !text?.trim())))
  none(airports.filter(({ lat, lon }) => !(Math.abs(lat) < 90 && Math.abs(lon) <= 180) || Math.abs(lat) + Math.abs(lon) < 0.5))
})

check('none that is closed, not open yet, or a joke', () => {
  none(airports.filter(({ name }) => /closed|duplicate|under construction|santa airport/i.test(name)))
})

check('the busiest ones are there, where they should be, with scheduled flights', () => {
  for (const [code, [lat, lon]] of Object.entries(BUSIEST)) {
    const airport = byCode.get(code)
    assert.ok(airport?.scheduled, `${code} has no scheduled flights`)
    assert.ok(Math.abs(airport.lat - lat) < 0.15 && Math.abs(airport.lon - lon) < 0.15, `${code} is at ${airport.lat}, ${airport.lon}`)
  }
})

check('those that moved are at their new place', () => {
  for (const [code, lat, lon] of [['HET', 40.48, 111.57], ['VTZ', 17.97, 83.5]]) {
    const airport = byCode.get(code)
    assert.ok(Math.abs(airport.lat - lat) < 0.05 && Math.abs(airport.lon - lon) < 0.05, `${code} is at ${airport.lat}, ${airport.lon}`)
  }
})

check('the airports of the opening flights have scheduled flights', () => {
  none(FLIGHTS.flatMap(({ from, to }) => [from, to]).filter(({ code }) => !byCode.get(code)?.scheduled), ({ code }) => code)
})

check('the major airports are in the list, the busiest first', () => {
  const major = JSON.parse(fs.readFileSync(new URL('../public/major-airports.json', import.meta.url)))
  assert.equal(new Set(major).size, major.length)
  none(major.filter(code => !byCode.get(code)?.scheduled), code => code)
  none(Object.keys(BUSIEST).filter(code => !major.slice(0, 70).includes(code)), code => code)
  assert.ok(major.length > 400 && major.length < 520, `${major.length} major airports`)
})

check('about as many as before', () => {
  const scheduled = airports.filter(airport => airport.scheduled).length
  assert.ok(airports.length > 8300 && airports.length < 8900, `${airports.length} airports`)
  assert.ok(scheduled > 3900 && scheduled < 4300, `${scheduled} with scheduled flights`)
})

console.log('\nAll airport list checks passed')
