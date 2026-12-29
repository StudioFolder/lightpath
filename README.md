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
- Animated flight playback with sun position sync
- Color and black-and-white visualization modes
- Shareable flight URLs that open the same flight in any timezone
- Optional overlays: airport dots, graticule, timezone boundaries, FIR boundaries, twilight lines, moon visibility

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
│   ├── AnimationControls.jsx
│   ├── MoonStat.jsx
│   └── ShareButton.jsx
├── services/
│   └── fr24.js          # FlightRadar24 API client
└── utils/
    ├── geoUtils.js      # Coordinate conversion + flight scaling
    ├── airportSearch.js # Airport search, local city names included
    ├── solarUtils.js    # Solar position + moon visibility calculations
    ├── openingFlight.js # The flights that play when the site opens
    ├── routePreview.js  # Estimated route on the globe before Start
    ├── cameraView.js    # Draws with the opening flights' own camera
    ├── skyClock.js      # The moment the globe is lit for
    ├── lightColours.js  # Colours of a path, by the light
    ├── air.js           # Glow of the air around the globe
    ├── relief.js        # Mountains with shadows, seen from close by
    ├── moon.js          # The moon of the opening flights, and its light on the sea
    ├── sceneUtils.js    # Labels on the globe
    ├── animationUtils.js # Fade animations
    ├── sceneWatcher.js  # Skips drawing while nothing moves
    ├── routeInterpolation.js # Real flight paths and timing
    ├── flightUrl.js     # Shareable links
    ├── captureUtils.js  # Screenshot capture for share cards
    ├── cardGenerator.js # Share card image generation
    └── shareUtils.js    # Web Share API wrapper

scripts/
├── build-airports.js    # OurAirports CSV → airports.json
├── build-city-names.js  # GeoNames + OurAirports → city-names.json
├── build-moon.py        # NASA's CGI Moon Kit → moon.webp
└── build-airlines.js    # iata-utils CSV → airlines.json

api/
├── flight-lookup.js     # FlightRadar24 proxy (Vercel function)
├── route-flights.js     # Flights between two airports (Vercel function)
├── _fr24.js             # Shared by the two: limits, saved answers, calls
└── _track.js            # Recorded track → smooth, timed path

tests/
├── flight-timing-test.mjs # Links, flight timing, moon visibility
├── flight-lookup-test.mjs # Flight lookup, cache, credit limit
├── route-flights-test.mjs # List of a route's flights, how long it is saved
├── airport-search-test.mjs # Local names, accents, order of results
└── opening-flight-test.mjs # Smooth camera, plane in sight, right times

public/
├── airports.json        # Pre-built airport database (~8,400 airports)
├── airlines.json        # Pre-built airline database (~1,080 airlines)
├── earth-texture.webp   # Custom Earth texture (lossless)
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
```

---

## Credits

Airport data: [OurAirports](https://ourairports.com/data/)
Astronomical calculations: [solar-calculator](https://www.npmjs.com/package/solar-calculator) (NOAA) and [suncalc](https://github.com/mourner/suncalc) (Jean Meeus)
Topography: [NASA](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/)
Moon: [NASA's Scientific Visualization Studio](https://svs.gsfc.nasa.gov/4720), from Lunar Reconnaissance Orbiter data

Designed and developed by [Studio Folder](https://www.studiofolder.it)


---

## License

This work is licensed under a [Creative Commons Attribution-NonCommercial 4.0 International License](https://creativecommons.org/licenses/by-nc/4.0/), except for the files listed in [`licenses/`](licenses/README.md), which have their own licence.

You are free to share and adapt this work with attribution, but not for commercial purposes. For any inquiries, contact folder@studiofolder.it.

© 2026 Studio Folder
