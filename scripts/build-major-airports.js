// Writes public/major-airports.json: the codes of the airports with the most departures, the busiest first. They
// have a larger dot on the globe, which can be pointed at and clicked. Run from the project root, after build-airports.js:
//   node scripts/build-major-airports.js
//
// Source: data/data-sources/airport-traffic-2026.csv, made from the flights seen in January-March and July-September 2026
// (https://github.com/MrAirspace/aircraft-flight-schedules, ODbL). The list has the same licence: see licenses/README.md.
import fs from "node:fs";

const MIN_DEPARTURES_PER_DAY = 30;

const at = (file) => new URL(`../${file}`, import.meta.url);
const known = new Map(JSON.parse(fs.readFileSync(at("public/airports.json"), "utf8")).map((airport) => [airport.iata, airport]));

const [header, ...rows] = fs.readFileSync(at("data/data-sources/airport-traffic-2026.csv"), "utf8").trim().split(/\r?\n/).map((row) => row.split(","));
const code = header.indexOf("iata"), departures = header.indexOf("departures_per_day");

const major = rows
  .filter((row) => Number(row[departures]) >= MIN_DEPARTURES_PER_DAY && known.get(row[code])?.scheduled)
  .sort((a, b) => b[departures] - a[departures])
  .map((row) => row[code]);

fs.writeFileSync(at("public/major-airports.json"), JSON.stringify(major));
console.log(`Wrote ${major.length} airports to public/major-airports.json, from ${major[0]} to ${major.at(-1)}`);
