import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = path.resolve(__dirname, "../data/data-sources/world-airports.csv");
const DEST = path.resolve(__dirname, "../public/airports.json");

const VALID_TYPES = new Set(["large_airport", "medium_airport", "small_airport"]);
const SHORT_TYPE = {
  large_airport: "large",
  medium_airport: "medium",
  small_airport: "small",
};

// OurAirports lists the town an airport stands in, which often isn't the city it
// serves (Malpensa is in Ferno). These get the city's name instead; the original
// town is kept in `alt`, so it can still be searched.
const CITY_OVERRIDES = {
  // Italy
  MXP: "Milan", LIN: "Milan", BGY: "Bergamo", TRN: "Turin", VRN: "Verona", TRS: "Trieste",
  // Rest of Europe
  CDG: "Paris", ORY: "Paris", LYS: "Lyon", MRS: "Marseille", TLS: "Toulouse", NCE: "Nice", LIL: "Lille",
  STN: "London", LTN: "Luton", MAN: "Manchester", BHX: "Birmingham", NCL: "Newcastle upon Tyne", LBA: "Leeds",
  BRU: "Brussels", LEJ: "Leipzig", GRZ: "Graz", OSL: "Oslo", HEL: "Helsinki", KRK: "Kraków",
  ATH: "Athens", OTP: "Bucharest", ZAG: "Zagreb", LJU: "Ljubljana", SKP: "Skopje", TIA: "Tirana",
  SAW: "Istanbul", ISL: "Istanbul", ADB: "İzmir",
  // Asia and Oceania
  NRT: "Tokyo", NGO: "Nagoya", KUL: "Kuala Lumpur", MNL: "Manila", HAN: "Hanoi", DPS: "Denpasar",
  PVG: "Shanghai", SHA: "Shanghai", CAN: "Guangzhou", CTU: "Chengdu", TFU: "Chengdu", MFM: "Macau",
  VVO: "Vladivostok", SYD: "Sydney",
  // Americas
  EZE: "Buenos Aires", MVD: "Montevideo", SJO: "San José", SAL: "San Salvador", HNL: "Honolulu",
};

// Italian entries carry the province code, e.g. "Venezia (VE)"
const ITALIAN_PROVINCE = /\s*\([A-Z]{2}\)$/;

function cityFor(row) {
  if (CITY_OVERRIDES[row.iata_code]) return CITY_OVERRIDES[row.iata_code];
  if (row.iso_country === "IT") return row.municipality.replace(ITALIAN_PROVINCE, "");
  return row.municipality;
}

// Parse a CSV line, respecting quoted fields that may contain commas
function parseCSVLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++; // skip escaped quote
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        fields.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
  }
  fields.push(current);
  return fields;
}

async function main() {
  const rl = readline.createInterface({
    input: fs.createReadStream(SRC),
    crlfDelay: Infinity,
  });

  let headers = null;
  const airports = [];
  const typeCounts = { large: 0, medium: 0, small: 0 };

  for await (const line of rl) {
    if (!headers) {
      headers = parseCSVLine(line);
      continue;
    }

    const fields = parseCSVLine(line);
    const row = {};
    headers.forEach((h, i) => (row[h] = fields[i] || ""));

    if (!VALID_TYPES.has(row.type)) continue;
    if (!row.iata_code) continue;
    if (!row.municipality) continue;

    typeCounts[SHORT_TYPE[row.type]]++;

    const city = cityFor(row);

    airports.push({
      iata: row.iata_code,
      icao: row.icao_code,
      name: row.name,
      municipality: city,
      ...(city !== row.municipality && { alt: row.municipality }),
      country: row.country_name,
      iso: row.iso_country,
      lat: parseFloat(row.latitude_deg),
      lon: parseFloat(row.longitude_deg),
      type: SHORT_TYPE[row.type],
      score: parseInt(row.score, 10) || 0,
    });
  }

  fs.writeFileSync(DEST, JSON.stringify(airports));

  const total = airports.length;
  console.log(`Wrote ${total} airports to ${path.relative(process.cwd(), DEST)}`);
  console.log(`  large:  ${typeCounts.large}`);
  console.log(`  medium: ${typeCounts.medium}`);
  console.log(`  small:  ${typeCounts.small}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
