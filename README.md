# Lightpath

**An interactive 3D visualization showing how flight paths intersect with Earth's day-night cycle.**

Lightpath calculates the flight trajectory between any two airports and visualizes how the route moves through different light conditions—from full daylight through twilight to darkness. The app uses accurate astronomical calculations to determine the sun's position and render precise twilight gradients along the path.

[lightpath.cc](https://lightpath.cc)

---

## What it does

- **Great circle routing** — Plots the shortest path between airports on a 3D globe
- **Real flight trajectories** — Look up any flight by callsign to trace its actual route using historical flight data
- **Solar illumination mapping** — Color-codes flight segments by daylight, twilight (civil/nautical/astronomical), and darkness
- **Time animation** — Watch flights move through changing light as Earth rotates
- **Moon visibility** — See when the moon is in view, from which side of the aircraft, and in which phase
- **Aurora** — See the aurora and where it can appear along the flight, from measured or forecast activity
- **Sea ice** — The average ice for the day of the flight at both poles, with glaciers and ice shelves
- **Opening flights** — Real routes play when the site opens, with the moon in its true place and phase, and end with a summary of when the moon and the aurora could be seen
- **Astronomical accuracy** — Uses NOAA equations for solar declination and Jean Meeus algorithms for solar position

---

## Tech stack

- **React 19** + **Three.js** for 3D rendering
- **Vite** for build tooling
- **solar-calculator** (NOAA) + **suncalc** for astronomical calculations
- **Custom GLSL shaders** for twilight visualization

---

## Key features

- Real-time solar position calculation
- Latitude-dependent twilight width modeling
- Two search modes: airport-to-airport routing (Great Circle Routes) and flight number lookup
- Real flights listed for any route
- City search in local languages
- Animated flight playback with sun position sync
- Color and black-and-white visualization modes
- Shareable flight URLs that open the same flight in any timezone
- Optional overlays: airport dots, graticule, timezone boundaries, FIR boundaries, twilight lines, moon visibility, aurora, sea ice

---

## Project structure
```
src/
├── App.jsx              # Main component (3D scene, state, non-panel UI)
├── App.css              # All styles
├── components/
│   ├── AirportSearchInput.jsx
│   ├── FlightInputPanel.jsx
│   ├── RouteFlights.jsx # Estimated route and real flights between two airports
│   ├── FadesOut.jsx     # What is taken out of the page fades first
│   ├── PlaybackPanel.jsx # Clocks, figures and Play while a flight is on the globe
│   ├── PathSlider.jsx   # Its slider
│   ├── SideMenu.jsx     # About, Data and Layers
│   ├── MoonStat.jsx
│   ├── PathTip.jsx      # What there is at the place of the path that is pointed at
│   ├── ShareLink.jsx    # Share: the link of what is on the globe
│   └── ShareButton.jsx  # Share card, hidden for now
├── services/
│   ├── fr24.js          # FlightRadar24 API client
│   ├── aurora.js        # Aurora activity for a flight
│   ├── auroraAlong.js   # The chance of an aurora along a flight
│   └── auroraWorker.js  # Works it out away from the page
└── utils/
    ├── geoUtils.js      # Coordinate conversion + flight scaling
    ├── flightTime.js    # How long an estimated flight takes, with the average winds
    ├── windTable.js     # Those winds, made by scripts/build-winds.py
    ├── airportSearch.js # Airport search, local city names included
    ├── times.js         # Local times at airports, durations
    ├── solarUtils.js    # Solar position + moon visibility calculations
    ├── flightScene.js   # How a flight looks and moves: path, plane, camera, summary
    ├── openingFlight.js # The flights that play when the site opens
    ├── searchedFlight.js # The estimated route and the flight that was searched
    ├── globeCamera.js   # Moves of the camera over the whole globe
    ├── cameraView.js    # Draws with the flights' own camera
    ├── skyClock.js      # The moment the globe is lit for
    ├── lightColours.js  # Colours of a path and darkness of the sky, by the light
    ├── pathExplorer.js  # Pointing at a path that has been flown
    ├── pathReading.js   # What there is at one place of it: light, moon, aurora
    ├── spotlight.js     # The light on that place
    ├── air.js           # Glow of the air around the globe
    ├── relief.js        # Mountains with shadows, seen from close by
    ├── moon.js          # The moon, and its light on the sea
    ├── moonFace.js      # What the moon looks like, on the globe and in the playback panel
    ├── moonPath.js      # When the moon can be seen, beside the path
    ├── ice.js           # Sea ice by day of the year, glaciers and ice shelves
    ├── auroraUtils.js   # Aurora calculation
    ├── auroraOval.js    # The aurora around the poles
    ├── auroraWings.js   # The aurora along the path
    ├── sceneUtils.js    # Labels on the globe
    ├── majorAirports.js # Larger dots, to point at and click
    ├── animationUtils.js # Fade animations
    ├── sceneWatcher.js  # Skips drawing while nothing moves
    ├── routeInterpolation.js # The path and timing of real flights
    ├── flightUrl.js     # Shareable links
    ├── captureUtils.js  # Screenshot capture for share cards
    ├── cardGenerator.js # Share card image generation
    └── shareUtils.js    # Web Share API wrapper

scripts/
├── build-airports.js    # OurAirports CSV → airports.json
├── build-major-airports.js # Departures in 2026 → major-airports.json
├── build-city-names.js  # GeoNames + OurAirports → city-names.json
├── build-moon.py        # NASA's CGI Moon Kit → moon.webp
├── build-winds.py       # ERA-Interim → src/utils/windTable.js
├── build-aurora-tables.py # OVATION Prime + Kp record → aurora-tables.json
├── build-sea-ice.py     # NOAA/NSIDC satellite record → sea-ice/
├── build-land-ice.py    # Outlines of ice sheets, ice shelves and glaciers → land-ice.webp
├── build-relief.py      # NOAA's ETOPO 2022 → earth-relief.avif and .jpg, in two sizes
└── build-airlines.js    # iata-utils CSV → airlines.json

api/
├── flight-lookup.js     # FlightRadar24 proxy (Vercel function)
├── route-flights.js     # Flights between two airports (Vercel function)
├── aurora.js            # Measured and forecast activity (Vercel function)
├── link-preview.js      # Titles of flight links in messaging apps and social networks (Vercel function)
├── _fr24.js             # Shared by the two: limits, saved answers, calls
└── _track.js            # Recorded track → smooth, timed path

tests/
├── flight-timing-test.mjs # Links, flight timing, estimated times with the wind, moon visibility
├── flight-lookup-test.mjs # Flight lookup, cache, credit limit
├── route-flights-test.mjs # List of a route's flights, how long it is saved
├── airport-search-test.mjs # Local names, accents, order of results
├── aurora-test.mjs      # Aurora calculation against the reference libraries
├── aurora-activity-test.mjs # Which activity a flight gets
├── link-preview-test.mjs # Titles of flight links, and who gets them
├── ice-test.mjs         # Which sea ice a date gets, whole files
├── opening-flight-test.mjs # Smooth camera and light, plane in sight, right times, place of the moon
└── searched-flight-test.mjs # The same for searched flights, with the slider, turning the globe and other dates

public/
├── airports.json        # Pre-built airport database (~8,500 airports)
├── major-airports.json  # The busiest of them, which can be clicked on the globe (ODbL)
├── airlines.json        # Pre-built airline database (~1,080 airlines)
├── city-names.json      # Names of cities in other languages
├── aurora-tables.json   # Strength of the aurora, by season and activity
├── earth-texture.webp   # Custom Earth texture (lossless)
├── earth-relief.avif    # Heights, with a smaller one for phones and a JPEG of each for older browsers
├── ocean-mask.webp      # Where the sea is (lossless)
├── moon.webp            # Near side of the moon: brightness and slopes
├── sea-ice/             # Average sea ice, one file every 5 days
├── land-ice.webp        # Ice sheets, ice shelves and glaciers (lossless)
├── graticule-10.geojson # Latitude/longitude grid
├── timezones.geojson    # Timezone boundaries
├── fir-regions.geojson  # Flight Information Region boundaries
└── fonts/               # ABC Repro, ABC Repro Mono
```

---

## Development
```bash
npm install
npm run dev
```

Build for production:
```bash
npm run build
```

Run the checks:
```bash
node tests/flight-timing-test.mjs
node tests/flight-lookup-test.mjs
node tests/route-flights-test.mjs
node tests/airport-list-test.mjs
node tests/airport-search-test.mjs
node tests/opening-flight-test.mjs
node tests/searched-flight-test.mjs
node tests/aurora-test.mjs
node tests/aurora-activity-test.mjs
node tests/link-preview-test.mjs
node tests/ice-test.mjs
```

---

## Credits

Airport data: [OurAirports](https://ourairports.com/data/)
Major airports: departures in 2026 from [aircraft-flight-schedules](https://github.com/MrAirspace/aircraft-flight-schedules) ([ODbL](https://opendatacommons.org/licenses/odbl/1-0/))
City names: [GeoNames](https://www.geonames.org/) (CC BY 4.0)
Astronomical calculations: [solar-calculator](https://www.npmjs.com/package/solar-calculator) (NOAA) and [suncalc](https://github.com/mourner/suncalc) (Jean Meeus)
Topography: [ETOPO 2022](https://doi.org/10.25921/fd45-gt74), NOAA National Centers for Environmental Information
Moon: [NASA's Scientific Visualization Studio](https://svs.gsfc.nasa.gov/4720), from Lunar Reconnaissance Orbiter data
Aurora: [OVATION Prime](https://github.com/lkilcommons/OvationPyme), activity from [GFZ Potsdam](https://kp.gfz.de/en/) (CC BY 4.0) and [NOAA](https://www.swpc.noaa.gov/products/planetary-k-index)
Average winds: [ERA-Interim](https://www.ecmwf.int/en/forecasts/dataset/ecmwf-reanalysis-interim), ECMWF (CC BY 4.0)
Sea ice: [NOAA/NSIDC](https://nsidc.org/data/g02202), average of 2016–2025
Glaciers and ice shelves: [SCAR Antarctic Digital Database](https://doi.org/10.5285/981b1444-c57e-40f1-b6e9-884b44cad00e) (CC BY 4.0), [PROMICE](https://doi.org/10.22008/FK2/O8CLRE) (CC BY 4.0) and [Natural Earth](https://www.naturalearthdata.com/)

Designed and developed by [Studio Folder](https://www.studiofolder.it)


---

## License

This work is licensed under a [Creative Commons Attribution-NonCommercial 4.0 International License](https://creativecommons.org/licenses/by-nc/4.0/), except for the files listed in [`licenses/`](licenses/README.md), which have their own licence.

You are free to share and adapt this work with attribution, but not for commercial purposes. For any inquiries, contact folder@studiofolder.it.

© 2026 Studio Folder
