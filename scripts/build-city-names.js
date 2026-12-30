// Writes public/city-names.json: the other names of the cities in public/airports.json, so
// that Roma, Rom and ローマ all find Rome. Run it again after build-airports.js.
//
// Sources, both in data/data-sources/:
// - cities5000.txt, from https://download.geonames.org/export/dump/cities5000.zip (CC BY 4.0)
// - world-airports.csv, the OurAirports list build-airports.js reads, for its keywords

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { simplify } from "../src/utils/airportSearch.js";

const at = (file) => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", file);
const MAX_DISTANCE_KM = 80; // from the airport to the city it serves

const airports = JSON.parse(fs.readFileSync(at("public/airports.json"), "utf8"));

const citiesByCountry = {};
for (const line of fs.readFileSync(at("data/data-sources/cities5000.txt"), "utf8").split("\n")) {
  const f = line.split("\t");
  if (f.length < 15) continue;
  const names = [f[1], ...f[3].split(",")].filter(Boolean);
  (citiesByCountry[f[8]] ??= []).push({ names, plain: new Set(names.map(simplify)), lat: +f[4], lon: +f[5], population: +f[14] });
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Names in the Latin alphabet are kept for every city. Those in other scripts only where that
// script is used: 東京 for Tokyo but not for Rome, which would make the file three times as big.
const SCRIPTS = [
  [/\p{Script=Cyrillic}/u, "RU UA BY BG RS MK ME BA KZ KG TJ UZ MN AM AZ GE MD"],
  [/\p{Script=Greek}/u, "GR CY"],
  [/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u, "JP CN TW HK MO SG MY"],
  [/\p{Script=Hangul}/u, "KR KP"],
  [/\p{Script=Hebrew}/u, "IL"],
  [/\p{Script=Arabic}/u, "AE BH DZ EG EH IQ IR JO KW LB LY MA MR OM PK PS QA SA SD SO SY TN YE AF IL TD DJ KM IN CN"],
  [/\p{Script=Devanagari}|\p{Script=Bengali}|\p{Script=Tamil}|\p{Script=Telugu}|\p{Script=Kannada}|\p{Script=Malayalam}|\p{Script=Gujarati}|\p{Script=Gurmukhi}|\p{Script=Oriya}|\p{Script=Sinhala}/u, "IN NP BD LK"],
  [/\p{Script=Thai}/u, "TH"], [/\p{Script=Lao}/u, "LA"], [/\p{Script=Khmer}/u, "KH"], [/\p{Script=Myanmar}/u, "MM"],
  [/\p{Script=Georgian}/u, "GE"], [/\p{Script=Armenian}/u, "AM"], [/\p{Script=Ethiopic}/u, "ET ER"],
];
const isUsedIn = (name, country) => {
  const other = [...name].filter((letter) => /\p{L}/u.test(letter) && !/\p{Script=Latin}|\p{Script=Common}/u.test(letter));
  return other.every((letter) => SCRIPTS.some(([script, countries]) => script.test(letter) && countries.includes(country)));
};

// Syracuse in New York was once called Milan: a name that belongs to a busier city stays with it
const busiest = {};
for (const a of airports) busiest[simplify(a.municipality)] = Math.max(busiest[simplify(a.municipality)] ?? 0, a.score);
const isTaken = (name, score) => busiest[simplify(name)] > score;

// The names worth keeping: not GeoNames' lower-case transcriptions, and none that starts a
// longer one, since the search finds that one too
function otherNames(names, known, { iso, score }) {
  const kept = new Map(known.map((name) => [simplify(name), null]));
  const byLength = names
    .filter((name) => name.length > 1 && !/^(\p{Ll}|Lungsod ng |Mji wa )/u.test(name) && isUsedIn(name, iso) && !isTaken(name, score))
    .sort((a, b) => b.length - a.length);
  for (const name of byLength) {
    const plain = simplify(name);
    if (plain && ![...kept.keys()].some((k) => k.startsWith(plain))) kept.set(plain, name);
  }
  return [...kept.values()].filter(Boolean).sort();
}

const cities = {};
for (const airport of airports) {
  const key = `${airport.iso}:${airport.municipality}`;
  if (airport.type === "small" || cities[key]) continue;
  const wanted = airport.municipality.split(/\s*[/(,]\s*/).map(simplify).filter(Boolean);
  const [city] = (citiesByCountry[airport.iso] ?? [])
    .filter((c) => wanted.some((name) => c.plain.has(name)) && distanceKm(airport, c) < MAX_DISTANCE_KM)
    .sort((a, b) => b.population - a.population);
  if (city) cities[key] = otherNames(city.names, [airport.municipality], airport);
}

const [header, ...rows] = fs.readFileSync(at("data/data-sources/world-airports.csv"), "utf8").split(/\r?\n/)
  .map((line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2] ?? "").replaceAll('""', '"')));
const column = (name) => header.findIndex((h) => h.replace("\uFEFF", "") === name);
const [iata, keywords] = [column("iata_code"), column("keywords")];
const keywordsByCode = Object.fromEntries(rows.filter((r) => r[iata] && r[keywords]).map((r) => [r[iata], r[keywords].split(/\s*,\s*/)]));

const byAirport = {};
for (const airport of airports) {
  if (airport.type === "small" || !keywordsByCode[airport.iata]) continue;
  const known = [airport.municipality, airport.name, ...(cities[`${airport.iso}:${airport.municipality}`] ?? [])];
  const names = otherNames(keywordsByCode[airport.iata], known, airport);
  if (names.length) byAirport[airport.iata] = names;
}
for (const key of Object.keys(cities)) if (!cities[key].length) delete cities[key];

fs.writeFileSync(at("public/city-names.json"), JSON.stringify({ cities, airports: byAirport }));
console.log(`Names for ${Object.keys(cities).length} cities and ${Object.keys(byAirport).length} airports`);
