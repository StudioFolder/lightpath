// Finds airports by code, city or airport name. Cities are found under their local names
// too, and under the names other languages give them: Roma and Rom for Rome.

const PLAIN = { ł: 'l', ø: 'o', đ: 'd', ð: 'd', ħ: 'h', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th' }
const MAX_RESULTS = 8

/** Lower case, without accents or punctuation: "São Paulo" and "sao paulo" become the same. */
export const simplify = (text) => text
  .toLowerCase()
  .normalize('NFD').replace(/\p{Diacritic}/gu, '').normalize('NFC')
  .replace(/[łøđðħıßæœþ]/g, letter => PLAIN[letter])
  .replace(/['’ʻʼ`.]/g, '')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
  .trim()

/**
 * @param {Object} airports - by IATA code
 * @param {{ cities: Object, airports: Object }} [names] - public/city-names.json
 * @returns {Array} what searchAirports looks through
 */
export function indexAirports(airports, names = { cities: {}, airports: {} }) {
  return Object.entries(airports).map(([code, airport]) => ({
    airport: { code, ...airport },
    code,
    cities: [airport.city, airport.alt].filter(Boolean).map(simplify),
    otherNames: [...(names.cities[`${airport.iso}:${airport.city}`] ?? []), ...(names.airports[code] ?? [])].map(simplify),
    name: simplify(airport.name),
  }))
}

// 0 is the best match, null none at all. A name in another language counts as much as the
// city's own once it is typed in full; until then it comes after, as many are obscure.
function rank({ code, cities, otherNames, name }, query, upperQuery) {
  if (code === upperQuery) return 0
  if (code.startsWith(upperQuery)) return 1
  const hasWord = (text) => ` ${text}`.includes(` ${query}`)
  if (cities.some(hasWord) || name.startsWith(query) || otherNames.includes(query)) return 2
  if (otherNames.some(other => other.startsWith(query))) return 3
  if (hasWord(name)) return 4
  return null
}

/** Best matches first. Among equals, airports with scheduled flights before the others, and busier ones before smaller ones. */
export function searchAirports(index, text) {
  const query = simplify(text)
  if (query.length < 2) return []
  const upperQuery = text.trim().toUpperCase()

  return index
    .map(entry => ({ airport: entry.airport, rank: rank(entry, query, upperQuery) }))
    .filter(match => match.rank !== null)
    .sort((a, b) => a.rank - b.rank || !!b.airport.scheduled - !!a.airport.scheduled || b.airport.score - a.airport.score)
    .slice(0, MAX_RESULTS)
    .map(match => match.airport)
}
