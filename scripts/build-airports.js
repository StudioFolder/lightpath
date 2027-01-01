// Writes public/airports.json from data/data-sources/world-airports.csv, the OurAirports list with
// names of countries and a score: https://ourairports.com/airports.csv (public domain). Download it
// again now and then, run this, then build-city-names.js and tests/airport-list-test.mjs: anyone can
// edit OurAirports, so look at what changed before publishing it. Last done on 1 January 2027.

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
  MXP: "Milan", LIN: "Milan", BGY: "Bergamo", TRN: "Turin", VRN: "Verona", TRS: "Trieste", AOI: "Ancona",
  CRV: "Crotone", VBS: "Brescia",
  // Rest of Europe
  CDG: "Paris", ORY: "Paris", LYS: "Lyon", MRS: "Marseille", TLS: "Toulouse", NCE: "Nice", LIL: "Lille",
  STN: "London", LTN: "Luton", MAN: "Manchester", BHX: "Birmingham", NCL: "Newcastle upon Tyne", LBA: "Leeds",
  BRU: "Brussels", LEJ: "Leipzig", GRZ: "Graz", OSL: "Oslo", HEL: "Helsinki", KRK: "Kraków",
  ATH: "Athens", OTP: "Bucharest", ZAG: "Zagreb", LJU: "Ljubljana", SKP: "Skopje", TIA: "Tirana",
  SAW: "Istanbul", ISL: "Istanbul", ADB: "İzmir", ADA: "Adana", COV: "Adana / Mersin",
  EDI: "Edinburgh", PIK: "Glasgow", NOC: "Knock", KIR: "Killarney", JER: "Jersey", IOM: "Castletown",
  LGG: "Liège", RNS: "Rennes", TLN: "Toulon", BSL: "Basel / Mulhouse", FMO: "Münster / Osnabrück",
  PAD: "Paderborn", FKB: "Karlsruhe / Baden-Baden", RZE: "Rzeszów", WMI: "Warsaw", OSR: "Ostrava",
  TZL: "Tuzla", BNX: "Banja Luka", CFU: "Corfu", ECN: "Nicosia", RMU: "Murcia", ACE: "Lanzarote", FUE: "Fuerteventura",
  // Asia and Oceania
  NRT: "Tokyo", NGO: "Nagoya", KUL: "Kuala Lumpur", MNL: "Manila", HAN: "Hanoi", DPS: "Denpasar",
  PVG: "Shanghai", SHA: "Shanghai", CAN: "Guangzhou", CTU: "Chengdu", TFU: "Chengdu", MFM: "Macau",
  VVO: "Vladivostok", NLI: "Nikolayevsk-on-Amur", SYD: "Sydney", TPE: "Taipei", MZG: "Magong", JNH: "Jiaxing", XNN: "Xining", LXA: "Lhasa",
  SDJ: "Sendai", AKJ: "Asahikawa", FSZ: "Shizuoka", GAJ: "Yamagata", ONJ: "Odate", KUT: "Kutaisi",
  ISB: "Islamabad", RJA: "Rajahmundry", AYJ: "Ayodhya", SAG: "Shirdi", KNO: "Medan", BDJ: "Banjarmasin",
  ILO: "Iloilo", CGY: "Cagayan de Oro", WGA: "Wagga Wagga", KGI: "Kalgoorlie",
  // Africa
  BJL: "Banjul", NBJ: "Luanda", SPX: "Cairo", BEN: "Benghazi", DJE: "Djerba", FEZ: "Fès", NDR: "Nador", OUD: "Oujda",
  ORN: "Oran", TLM: "Tlemcen", MRU: "Port Louis", RUN: "Saint-Denis",
  // Americas
  EZE: "Buenos Aires", MVD: "Montevideo", SJO: "San José", SAL: "San Salvador", HNL: "Honolulu",
  IAD: "Washington", CCS: "Caracas", TAM: "Tampico", ANU: "St. John's", EIS: "Road Town", PIE: "Clearwater",
  VPS: "Destin", OAJ: "Jacksonville", MBS: "Saginaw", CMI: "Champaign", TTN: "Trenton", MQT: "Marquette",
  CKB: "Clarksburg",
};

// Airports with scheduled flights, or regular ones to a mine, that OurAirports gives no town for.
// The others without one are left out.
const MISSING_CITIES = {
  // Australia and New Zealand
  BRK: "Bourke", BQL: "Boulia", BUC: "Burketown", BVI: "Birdsville", BWB: "Barrow Island", BXG: "Bendigo",
  BYP: "Barimunya", CAZ: "Cobar", CED: "Ceduna", CMA: "Cunnamulla", CNB: "Coonamble", CNC: "Coconut Island",
  CTN: "Cooktown", CUY: "Cue", DMD: "Doomadgee", FIZ: "Fitzroy Crossing", JCK: "Julia Creek", KFG: "Kalkarindji",
  KGC: "Kingscote", KNS: "King Island", KRB: "Karumba", LEL: "Gapuwiyak", LER: "Leinster", LHG: "Lightning Ridge",
  MKR: "Meekatharra", MMG: "Mount Magnet", OKY: "Oakey", ONG: "Mornington Island", ONS: "Onslow", PMK: "Palm Island",
  PTJ: "Portland", PUG: "Port Augusta", RAM: "Ramingining", RCM: "Richmond", SGO: "St George", TEF: "Telfer",
  ULP: "Quilpie", WGE: "Walgett", WHB: "Eliwana", WIN: "Winton", WLE: "Miles", WLP: "West Angelas", WME: "Mount Keith",
  WUN: "Wiluna", HKK: "Hokitika", PPQ: "Paraparaumu", TIU: "Timaru",
  // French Polynesia
  AXR: "Arutua", FAV: "Fakarava", GMR: "Mangareva", MAU: "Maupiti", MVT: "Mataiva", PKP: "Puka-Puka",
  RGI: "Rangiroa", RUR: "Rurutu", RVV: "Raivavae", TKP: "Takapoto", TKX: "Takaroa", TUB: "Tubuai", XMH: "Manihi",
  // Asia
  LOE: "Loei", LPT: "Lampang", MAQ: "Mae Sot", NAW: "Narathiwat", NNT: "Nan", PHY: "Phetchabun",
  SNO: "Sakon Nakhon", THS: "Sukhothai", BUP: "Bathinda", JRG: "Jharsuguda", JSA: "Jaisalmer", PXN: "Purnia",
  TEZ: "Tezpur", HRF: "Hoarafushi", KHD: "Khorramabad", SDG: "Sanandaj", COQ: "Choibalsan", EYK: "Beloyarsky",
  // Africa
  SPY: "San-Pédro",
};

// What OurAirports doesn't have yet, by its own code for the airport
const MISSING_CODES = { VEPU: "PXN" };

// In the list, but not an airport to fly from: a joke at the North Pole
const NOT_REAL = new Set(["XXX"]);
const NOT_OPEN = /\s*[([](closed|duplicate|under construction)[)\]]\s*/i;
const OPEN_BY_NOW = new Set(["BZJ"]); // since November 2025, whatever its name says

// Airlines flew here with the same flight numbers all through 2026, but OurAirports says that
// there are no scheduled flights
const ALSO_SCHEDULED = new Set([
  "BJI", "FMN", "BZJ", "LIJ", "XNT", "JRJ", "BKB", "IXX", "PXN", "RQY", "SSE", "SXV", "VDY",
  "DHI", "RJB", "LLJ", "OAG", "UKA", "PTX", "RGK",
]);

// Codes that an airport had until lately, so that older links and flights still find it
const FORMER_CODES = {
  DJT: ["PBI", "KPBI"], // West Palm Beach, since 18 August 2026
  VTZ: ["VOVZ"], // Visakhapatnam moved to a new airport, 17 August 2026
  ISU: ["ORSU"],
};

// Italian entries carry the province code, e.g. "Venezia (VE)", and British ones the county:
// "Exeter, Devon"
const ITALIAN_PROVINCE = /\s*\([A-Z]{2}\)$/;
const BRITISH_COUNTY = /,.*$/;

function cityFor(row) {
  const city = CITY_OVERRIDES[row.iata_code] ?? MISSING_CITIES[row.iata_code];
  if (city) return city;
  if (row.iso_country === "IT") return row.municipality.replace(ITALIAN_PROVINCE, "");
  if (row.iso_country === "GB") return row.municipality.replace(BRITISH_COUNTY, "");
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
  let scheduled = 0;

  for await (const line of rl) {
    if (!headers) {
      headers = parseCSVLine(line);
      continue;
    }

    const fields = parseCSVLine(line);
    const row = {};
    headers.forEach((h, i) => (row[h] = fields[i] || ""));

    row.iata_code ||= MISSING_CODES[row.ident] ?? "";

    if (!VALID_TYPES.has(row.type)) continue;
    if (!row.iata_code || NOT_REAL.has(row.iata_code)) continue;
    if (!row.municipality && !MISSING_CITIES[row.iata_code]) continue;
    if (NOT_OPEN.test(row.name) && !OPEN_BY_NOW.has(row.iata_code)) continue;

    typeCounts[SHORT_TYPE[row.type]]++;

    const city = cityFor(row);
    const isScheduled = row.scheduled_service === "1" || ALSO_SCHEDULED.has(row.iata_code);
    if (isScheduled) scheduled++;

    airports.push({
      iata: row.iata_code,
      // Where the official code is missing, the one that pilots use is the same kind of code
      icao: row.icao_code || (/^[A-Z]{4}$/.test(row.gps_code) ? row.gps_code : ""),
      ...(FORMER_CODES[row.iata_code] && { former: FORMER_CODES[row.iata_code] }),
      name: row.name.replace(NOT_OPEN, "").replace(/\s+/g, " ").trim(),
      municipality: city,
      ...(row.municipality && city !== row.municipality && { alt: row.municipality }),
      country: row.country_name,
      iso: row.iso_country,
      lat: parseFloat(row.latitude_deg),
      lon: parseFloat(row.longitude_deg),
      type: SHORT_TYPE[row.type],
      score: parseInt(row.score, 10) || 0,
      ...(isScheduled && { scheduled: true }),
    });
  }

  fs.writeFileSync(DEST, JSON.stringify(airports));

  const total = airports.length;
  console.log(`Wrote ${total} airports to ${path.relative(process.cwd(), DEST)}`);
  console.log(`  large:  ${typeCounts.large}`);
  console.log(`  medium: ${typeCounts.medium}`);
  console.log(`  small:  ${typeCounts.small}`);
  console.log(`  with scheduled flights: ${scheduled}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
