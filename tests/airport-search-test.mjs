/**
 * Airport search: local names, accents, and that ordinary searches still put the busiest
 * airport first. Run with:
 *   node tests/airport-search-test.mjs
 */
import fs from 'node:fs'
import { indexAirports, searchAirports } from '../src/utils/airportSearch.js'

const read = (file) => JSON.parse(fs.readFileSync(new URL(file, import.meta.url)))
const airports = Object.fromEntries(read('../public/airports.json').map(a => [a.iata, { ...a, city: a.municipality }]))
const index = indexAirports(airports, read('../public/city-names.json'))
const codes = (query) => searchAirports(index, query).map(a => a.code)

let failures = 0
// The airports listed must be among the results, and the first of them on top
const finds = (query, ...wanted) => {
  const got = codes(query)
  const ok = got[0] === wanted[0] && wanted.every(code => got.includes(code))
  if (!ok) failures++
  console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${query}: ${got.join(' ') || 'nothing'}${ok ? '' : ` (wanted ${wanted.join(' ')})`}`)
}

console.log('Local names')
finds('Roma', 'FCO', 'CIA'); finds('Milano', 'MXP', 'LIN'); finds('München', 'MUC'); finds('Munchen', 'MUC'); finds('Firenze', 'FLR')
finds('Praha', 'PRG'); finds('Warszawa', 'WAW'); finds('København', 'CPH'); finds('Kobenhavn', 'CPH'); finds('Wien', 'VIE'); finds('Köln', 'CGN')
finds('Genève', 'GVA'); finds('Lisboa', 'LIS'); finds('Bruxelles', 'BRU'); finds('Brussel', 'BRU'); finds('Sevilla', 'SVQ'); finds('Napoli', 'NAP')
finds('Torino', 'TRN'); finds('Venezia', 'VCE'); finds('Genova', 'GOA'); finds('Göteborg', 'GOT'); finds('Athina', 'ATH'); finds('București', 'OTP')
finds('Москва', 'SVO'); finds('東京', 'HND', 'NRT'); finds('北京', 'PEK'); finds('서울', 'ICN'); finds('Αθήνα', 'ATH'); finds('القاهرة', 'CAI')
console.log('Names in other languages')
finds('Londra', 'LHR', 'LGW'); finds('Parigi', 'CDG', 'ORY'); finds('Nizza', 'NCE'); finds('Monaco di Baviera', 'MUC'); finds('Mailand', 'MXP', 'LIN')
finds('Nueva York', 'JFK'); finds('Lione', 'LYS'); finds('Tokio', 'HND', 'NRT'); finds('Florence', 'FLR'); finds('Naples', 'NAP'); finds('Cologne', 'CGN'); finds('Venice', 'VCE')
console.log('Accents and punctuation')
finds('Sao Paulo', 'GRU'); finds('Malaga', 'AGP'); finds('Zürich', 'ZRH'); finds('Zurich', 'ZRH'); finds('St Petersburg', 'LED'); finds('Reykjavik', 'KEF')
console.log('New, moved and renamed airports')
finds('DJT', 'DJT'); finds('PBI', 'DJT'); finds('Western Sydney', 'WSI'); finds('Sydney', 'SYD', 'WSI'); finds('Luanda', 'NBJ', 'LAD'); finds('Purnia', 'PXN')
console.log('The city that an airport is for')
finds('Taipei', 'TPE', 'TSA'); finds('Rennes', 'RNS'); finds('Basel', 'BSL'); finds('Liège', 'LGG'); finds('Washington', 'IAD', 'DCA'); finds('Glasgow', 'GLA', 'PIK'); finds('Edinburgh', 'EDI')
console.log('As before')
finds('Milan', 'MXP', 'LIN', 'BGY'); finds('London', 'LHR', 'LGW', 'STN', 'LTN', 'LCY'); finds('New York', 'JFK', 'LGA'); finds('Paris', 'CDG', 'ORY'); finds('Tokyo', 'HND', 'NRT')
finds('Rome', 'FCO', 'CIA'); finds('LHR', 'LHR'); finds('jfk', 'JFK'); finds('Heathrow', 'LHR'); finds('Ferno', 'MXP'); finds('San Francisco', 'SFO'); finds('Los Angeles', 'LAX')
finds('Bali', 'DPS'); finds('Berlin', 'BER'); finds('Madrid', 'MAD'); finds('Sydney', 'SYD'); finds('York', 'JFK')

if (searchAirports(index, 'x').length || searchAirports(index, '  ').length) { failures++; console.log('  FAIL  short searches give nothing') }
console.log(failures === 0 ? '\nAll airport search checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
