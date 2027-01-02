import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import './App.css'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import tzlookup from 'tz-lookup'
import pointInPolygon from 'point-in-polygon-hao'
import { DateTime } from 'luxon'
import packageJson from '../package.json'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { useNavigate, useParams } from 'react-router-dom'
import { latLonToVector3, getViewportScale } from './utils/geoUtils'
import { indexAirports, searchAirports as searchAirportIndex } from './utils/airportSearch'
import { getSubsolarPoint, computeMoonSummary } from './utils/solarUtils'
import { setLabelsPaper } from './utils/sceneUtils'
import { animateValue } from './utils/animationUtils'
import { createSceneWatcher } from './utils/sceneWatcher'
import { medianKp } from './utils/auroraUtils'
import { createAuroraOval } from './utils/auroraOval'
import { createAir } from './utils/air'
import { addRelief, HEIGHT_OF } from './utils/relief'
import { createMoon } from './utils/moon'
import { createIce } from './utils/ice'
import { createEclipseLayer, isEclipseLayerSupported } from './utils/eclipseLayer'
import { loadMap } from './utils/mapTexture'
import { createOpeningFlight } from './utils/openingFlight'
import { createSearchedFlight } from './utils/searchedFlight'
import { createPathExplorer, createTipPlace } from './utils/pathExplorer'
import { readPath } from './utils/pathReading'
import PathTip from './components/PathTip'
import { createGlobeCamera, viewFrom, viewOfCity, viewOfRoute, USUAL_FOV } from './utils/globeCamera'
import { layOut, placesAlong, pathOf } from './utils/flightScene'
import { createCameraView } from './utils/cameraView'
import { createSkyClock } from './utils/skyClock'
import { createMajorAirports } from './utils/majorAirports'
import { lookupFlight } from './services/fr24'
import { loadAuroraTables, loadAuroraActivity, typicalAurora, kpAt } from './services/aurora'
import { seeAuroraAlong } from './services/auroraAlong'
import { seeEclipseAlong } from './utils/eclipseAlong'
import { createFlownPath } from './utils/routeInterpolation'
import { buildRoutePath, parseUrlDeparture } from './utils/flightUrl'
import FlightInputPanel from './components/FlightInputPanel'
import SideMenu from './components/SideMenu'
import ShareButton from './components/ShareButton'
import ShareLink from './components/ShareLink'
import PlaybackPanel from './components/PlaybackPanel'

// Flight-mode route curve tangent strength: 1 = fully smooth centripetal,
// lower = straighter between track points (see RouteCurve). The points come
// evenly spaced and already smoothed from api/_track.js.
const ROUTE_CURVE_TENSION = 1
const HOME_DISTANCE = 3.5  // from the globe's centre to the camera, where the whole globe is in view

// ===== THEME COLOR CONSTANTS =====
// Single source of truth for background colors used in Three.js scene,
// document body, and meta theme-color. Mirror values in App.css :root / .bw-mode.
const BG_COLOR_DARK = '#2a2d31'   // tweak this to test color mode background
const BG_COLOR_BW   = '#f5f5f5'
const BG_COLOR_NIGHT = '#0d0f14'  // the sky while the plane is in the night

// ===== DRAWING AND PLAYBACK (milliseconds) =====
const MAX_IDLE_MS = 1000          // redraw at least this often, as a safety net
const PANEL_FADE_MS = 200         // as .flight-input.fading in App.css
const PHONE_MIN_FRAME_MS = 10     // caps 120 Hz phones at 60 frames a second, lets 60 and 90 Hz ones through
const AURORA_REFRESH_MS = 15 * 60 * 1000  // how often to ask for newer aurora activity
const AURORA_SAMPLES = 480          // points along the path where the chance of an aurora is worked out
const MOON_SAMPLES = 2000           // places along a flight where the moon is looked for
const PANEL_UPDATE_MS = 30        // how often the slider and times follow the plane during playback
const LOADING_WAIT_MS = 5000      // a flight waits this long at most for the rest of the globe to load

const screenSize = () => ({ width: window.innerWidth, height: window.innerHeight })
/** How far down the search panel reaches. */
const searchPanelBottom = () => {
  const wrapper = document.querySelector('.flight-input-wrapper')
  const parts = [...wrapper.children].filter(part => !part.matches('.leaving'))
  // Where they end up, also while they are still moving there
  return wrapper.getBoundingClientRect().top + Math.max(...parts.map(part => part.offsetTop + part.offsetHeight))
}

const isMotionReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// How fast the globe turns when it is dragged, by the camera's distance. Where the whole globe is in view, the
// ground moves about twice as far as the finger; the closer it is, the more it stays under it
const rotateSpeedFrom = (distance) => {
  const share = Math.min(1, (distance - 2) / (HOME_DISTANCE - 2))
  return 0.4 * share * (0.45 + 0.55 * share)
}

// Relief of the globe: from 7 (far) to 14 (close), by the camera's distance
const bumpFromRadius = (r) => 7 + (3.5 - Math.max(2.3, Math.min(3.5, r))) / (3.5 - 2.3) * 7

function App() {
  const navigate = useNavigate()
  const params = useParams()

  // ===== STATE =====
  // Loading
  const [isLoading, setIsLoading] = useState(true)
  const [departureTime, setDepartureTime] = useState(new Date())
  
  // Airport Search & Selection
  const [departureCode, setDepartureCode] = useState('')
  const [arrivalCode, setArrivalCode] = useState('')
  const [airports, setAirports] = useState(null)
  const [majorCodes, setMajorCodes] = useState(null)  // of the airports with the most departures, the busiest first
  const [airportsIcao, setAirportsIcao] = useState(null)
  const [airlines, setAirlines] = useState(null)
  const [cityNames, setCityNames] = useState(null)  // local and foreign names, loaded once the globe is up
  const [departureAirport, setDepartureAirport] = useState(null)
  const [arrivalAirport, setArrivalAirport] = useState(null)
  const [searchEditing, setSearchEditing] = useState(0)
  const [pendingUrlFlight, setPendingUrlFlight] = useState(false)
  const [pendingCallsignStart, setPendingCallsignStart] = useState(false)
  
  // Flight Calculation & Animation
  const [flightPath, setFlightPath] = useState(null)
  const [flightResults, setFlightResults] = useState(null)
  const [pathReading, setPathReading] = useState(null)      // what there is at the place of the path that is pointed at, see pathReading.js
  const pathTipRef = useRef(null), pathHintRef = useRef(null)
  const [isPathExplored, setIsPathExplored] = useState(false)
  const alongPathRef = useRef({ moon: null, aurora: null, eclipse: null })      // what there is along the path, as drawn
  const [isPlaying, setIsPlaying] = useState(false)
  const [animationProgress, setAnimationProgress] = useState(0)
  
  // Flight Search Mode
  const [searchMode, setSearchMode] = useState('route')  // 'route' | 'callsign'
  const [callsignInput, setCallsignInput] = useState('')
  const [callsignSearchResult, setCallsignSearchResult] = useState(null)
  const [callsignError, setCallsignError] = useState(null)
  const [isCallsignSearching, setIsCallsignSearching] = useState(false)
  const [isOpening, setIsOpening] = useState(!params.segment1 && !params.callsign)  // the opening flight plays until something is searched
  const [openingDeparture, setOpeningDeparture] = useState(null)  // of the opening flight on show (ms)
  const [isRouteFlightLoading, setIsRouteFlightLoading] = useState(false)
  const [routeFlightError, setRouteFlightError] = useState(null)

  // UI State
  const [showAirports, setShowAirports] = useState(true)
  const [globeLines, setGlobeLines] = useState('graticule')  // 'graticule', 'timezones', 'airspace', or null: one at a time
  const [, setShowPlaneIcon] = useState(true)
  const showGraticule = globeLines === 'graticule', showTimezones = globeLines === 'timezones', showFirRegions = globeLines === 'airspace'
  const toggleGlobeLines = (id) => setGlobeLines(current => current === id ? null : id)
  const [showMoonPath, setShowMoonPath] = useState(true)
  const [showAurora, setShowAurora] = useState(true)
  const [showSeaIce, setShowSeaIce] = useState(true)
  const [auroraNote, setAuroraNote] = useState(null)  // says where the aurora's strength comes from
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false)
  const [panelKey, setPanelKey] = useState(0)  // a new key empties the search panel
  const [isPanelFading, setIsPanelFading] = useState(false) // Drives .fading class for mobile collapse/expand fade-then-switch pattern
  const [autoRotate, setAutoRotate] = useState(true)
  const [isBWMode, setIsBWMode] = useState(false)
  const [followPlaneMode, setFollowPlaneMode] = useState(true)
  const [showTwilightLines, setShowTwilightLines] = useState(false) 
  
  // Accordion/Info State
  const [menuPage, setMenuPage] = useState(null)   // 'about', 'data', 'layers', or null when closed
  const [menuTexts, setMenuTexts] = useState({ about: '', data: '' })

  // Mobile Detection
  // Compute initial mobile state synchronously so the scene effect can use it
  const isMobileInitial = typeof window !== 'undefined' && (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
    (('ontouchstart' in window || navigator.maxTouchPoints > 0) && window.innerWidth <= 768)
  )
  const [isMobile, setIsMobile] = useState(isMobileInitial)
  const [showMobileMenu, setShowMobileMenu] = useState(false)
  const [isMobileMenuClosing, setIsMobileMenuClosing] = useState(false)
  const [isMobileMenuAnimating, setIsMobileMenuAnimating] = useState(false) // Guards hamburger button against re-trigger during close animation
  const [isHamburgerOpen, setIsHamburgerOpen] = useState(false)

  // ===== REFS =====
  // Three.js Core
  const canvasRef = useRef(null)
  const sceneRef = useRef(null)
  const cameraRef = useRef(null)
  const rendererRef = useRef(null)
  const controlsRef = useRef(null)
  const tooltipRef = useRef(null)
  const raycasterRef = useRef(new THREE.Raycaster())
  const mouseRef = useRef(new THREE.Vector2())
  const highlightedTimezoneRef = useRef(null)
  const lastMousePos = useRef(null)

  // Three.js Scene Objects - Visualization
  const searchedRef = useRef(null)  // the estimated route and the flight that was searched, see searchedFlight.js
  const auroraOvalRef = useRef(null)
  const auroraShownRef = useRef(1)  // the layer's own opacity, 0 when it is switched off
  const moonShownRef = useRef(1)
  const auroraActivityRef = useRef({ previous: null, current: null, mix: 1 })  // see loadAuroraActivity; mix eases from one to the other
  const twilightSphereRef = useRef(null)
  const airRef = useRef(null)    // the glow around the globe
  const iceRef = useRef(null)    // sea ice and glaciers, see ice.js
  const seaIceShownRef = useRef(1)  // 0 when the layer is switched off
  const eclipseLayerRef = useRef(null)  // the moon's shadow and the path of totality, see eclipseLayer.js; null when unsupported
  const skyColorRef = useRef(new THREE.Color(BG_COLOR_DARK))    // of the mode; the night darkens it
  const twilightLinesRef = useRef({
    terminatorDay: null,
    terminatorNight: null,
    civilDay: null,
    civilNight: null,
    nauticalDay: null,
    nauticalNight: null,
    astronomicalDay: null,
    astronomicalNight: null
  })
 
  // Three.js Materials & Textures
  const earthMaterialRef = useRef(null)
  const oceanShaderUniformsRef = useRef(null)
  const oceanMaskTextureRef = useRef(null)
  const ambientLightRef = useRef(null)
  
  // Animation & Flight Data
  const flightDataRef = useRef(null)
  const animationProgressRef = useRef(0)
  const isScrubbingRef = useRef(false)  // the slider is being held
  
  // Feature Toggles (synced with state)
  const autoRotateRef = useRef(true)
  const showPlaneIconRef = useRef(true)
  const isBWModeRef = useRef(false)
  const followPlaneModeRef = useRef(false)
  const isPlayingRef = useRef(false)

  // Scaling
  const viewportScaleRef = useRef(getViewportScale(window.innerWidth))
  const targetBumpScaleRef = useRef(7)
  
  // External Data & Intervals
  const timezoneDataRef = useRef(null)
  const firDataRef = useRef(null)
  const highlightedFirRef = useRef(null)

  // Before a flight is played
  const openingRef = useRef(null)          // see openingFlight.js
  const loadingRef = useRef(new Set(['globe', 'relief', 'aurora', 'names']))  // slow to load or prepare: once a flight moves, nothing should hold it up
  const openingNoteRef = useRef(null)
  const lookingAtTimeRef = useRef(null)    // take-off of what has been chosen in the panel, before Start (ms)
  const globeCameraRef = useRef(null)      // moves the camera, see globeCamera.js
  const panelBottomRef = useRef(0)  // how far down the search panel reaches; the flights stay clear of it
  const playbackTopRef = useRef(Infinity)  // and where the playback panel begins
  const foldTimerRef = useRef(null)
  const majorAirportsRef = useRef(null)    // see majorAirports.js
  const chooseAirportRef = useRef(null)    // what a click on one of them does
  const auroraFadeRef = useRef({ opacity: 0, share: 1 })  // share: 0 once a flight has landed

  // Every fade of the aurora's oval goes through here, so none can bring it back while its layer is off
  const setOval = (change) => {
    const { opacity, share } = Object.assign(auroraFadeRef.current, change)
    const oval = auroraOvalRef.current, shown = opacity * auroraShownRef.current * share
    if (!oval) return
    oval.setOpacity(shown)
    oval.mesh.visible = shown > 0
  }

  // Inverse of latLonToVector3: convert a point on the sphere back to lat/lon
  const vector3ToLatLon = (v) => {
    const radius = v.length()
    const lat = 90 - Math.acos(v.y / radius) * (180 / Math.PI)
    const lon = Math.atan2(v.z, -v.x) * (180 / Math.PI) - 180
    return { lat, lon: ((lon + 540) % 360) - 180 }
  }

  // Calculate points along a twilight boundary with latitude-dependent width
  const calculateTwilightBoundary = (sunDirection, baseElevationAngle, sunDeclination) => {
    const points = []
    const numPoints = 360
    
    // Subsolar point
    const subsolarLat = Math.asin(sunDirection.y)
    const subsolarLon = Math.atan2(sunDirection.z, -sunDirection.x)
    
    // Base approach: start with simple circle, then adjust radius based on latitude
    for (let i = 0; i <= numPoints; i++) {
      const bearing = (i / numPoints) * 2 * Math.PI
      
      // Start with base angular radius (for equator)
      const baseAngularRadius = (90 - baseElevationAngle) * Math.PI / 180
      
      // Calculate initial point
      let lat = Math.asin(
        Math.sin(subsolarLat) * Math.cos(baseAngularRadius) +
        Math.cos(subsolarLat) * Math.sin(baseAngularRadius) * Math.cos(bearing)
      )
      
      let lon = subsolarLon + Math.atan2(
        Math.sin(bearing) * Math.sin(baseAngularRadius) * Math.cos(subsolarLat),
        Math.cos(baseAngularRadius) - Math.sin(subsolarLat) * Math.sin(lat)
      )
      
      // Now adjust based on latitude effects (only for twilight lines, not terminator)
      if (baseElevationAngle !== 0) {
        const latDeg = lat * 180 / Math.PI
        const absLatitude = Math.abs(latDeg)
        
        // Calculate obliquity factor (from shader)
        const latitudeFactor = Math.cos(absLatitude * Math.PI / 180)
        const declinationDiff = Math.abs(latDeg - sunDeclination)
        const declinationFactor = 1.0 + (declinationDiff / 90.0) * 0.5
        const latitudeEffect = 1.0 + (1.4 - 1.0) * (1.0 - latitudeFactor)
        const obliquityFactor = latitudeEffect * declinationFactor
        
        // Apply obliquity factor with reduced strength (blend with base value)
        const blendFactor = 0.2  // Only apply 20% of the obliquity effect
        const effectiveObliquity = 1.0 + (obliquityFactor - 1.0) * blendFactor
        
        // Adjust the elevation angle based on obliquity
        const adjustedElevation = baseElevationAngle * effectiveObliquity
        
        // Recalculate with adjusted radius
        const adjustedAngularRadius = (90 - adjustedElevation) * Math.PI / 180
        
        lat = Math.asin(
          Math.sin(subsolarLat) * Math.cos(adjustedAngularRadius) +
          Math.cos(subsolarLat) * Math.sin(adjustedAngularRadius) * Math.cos(bearing)
        )
        
        lon = subsolarLon + Math.atan2(
          Math.sin(bearing) * Math.sin(adjustedAngularRadius) * Math.cos(subsolarLat),
          Math.cos(adjustedAngularRadius) - Math.sin(subsolarLat) * Math.sin(lat)
        )
      }
      
      // Convert to 3D coordinates
      const radius = 2.001
      const phi = Math.PI / 2 - lat
      const theta = lon
      
      const x = -radius * Math.sin(phi) * Math.cos(theta)
      const y = radius * Math.cos(phi)
      const z = radius * Math.sin(phi) * Math.sin(theta)
      
      points.push(new THREE.Vector3(x, y, z))
    }
    
    return points
  }

  // Update twilight boundary lines based on sun direction. Runs every frame, so lines
  // already drawn for this time are skipped, and so are hidden ones: all of them while
  // the layer is off (the default), and the night-side twilight lines always, as they
  // are never shown.
  const updateTwilightLines = (sunDirection, time, sunDeclination) => {
    const lines = twilightLinesRef.current
    if (!lines.terminatorDay) return

    const updateLine = (line, direction, elevationAngle) => {
      if (!line.visible || line.userData.time === time) return
      line.userData.time = time

      // Line2 uses a flat position array instead of setFromPoints
      const positions = []
      calculateTwilightBoundary(direction, elevationAngle, sunDeclination).forEach(p => {
        positions.push(p.x, p.y, p.z)
      })
      line.geometry.setPositions(positions)

      // Dashed lines need distances; the terminator is solid
      if (elevationAngle !== 0) line.computeLineDistances()
    }

    const antisolarDirection = sunDirection.clone().multiplyScalar(-1)

    updateLine(lines.terminatorDay, sunDirection, 0)
    updateLine(lines.civilDay, sunDirection, -6)
    updateLine(lines.nauticalDay, sunDirection, -12)
    updateLine(lines.astronomicalDay, sunDirection, -18)

    updateLine(lines.terminatorNight, antisolarDirection, 0)
    updateLine(lines.civilNight, antisolarDirection, -6)
    updateLine(lines.nauticalNight, antisolarDirection, -12)
    updateLine(lines.astronomicalNight, antisolarDirection, -18)
  }

  // Read URL parameters and set up flight data
  useEffect(() => {
    const segment = params.segment1 || params.callsign
    if (!segment) return
    if (!airports || !airportsIcao) return

    // Disambiguate: if segment contains a hyphen and both parts are 3-letter codes, it's route mode
    const isRouteMode = segment.includes('-') && segment.split('-').length === 2
      && segment.split('-').every(part => part.length === 3)

    if (isRouteMode) {
      const [from, to] = segment.split('-').map(code => airports[code] ? code : airportsIcao[code]?.iata)      // an old link may have a code that has changed
      if (!airports[from] || !airports[to]) return
      const flightDateTime = parseUrlDeparture(params.date, params.time)
      if (!flightDateTime) return
      setDepartureCode(from)
      setDepartureAirport(airports[from])
      setArrivalCode(to)
      setArrivalAirport(airports[to])
      setDepartureTime(flightDateTime)
      setPendingUrlFlight(true)
    } else {
      // Callsign mode: segment is a flight number
      const flightNumber = segment.toUpperCase()
      setSearchMode('callsign')
      setCallsignInput(flightNumber)

      // If a valid date/time is provided, use it
      const urlDeparture = parseUrlDeparture(params.date, params.time, { assumeUtc: true })
      if (urlDeparture) setDepartureTime(urlDeparture)

      // Auto-trigger lookup
      lookupFlight(flightNumber).then(result => {
        if (!result) {
          setCallsignError('Flight not found')
          return
        }
        setCallsignSearchResult(result)

        // If no valid date/time in URL, use typical departure time
        if (!urlDeparture) {
          if (result.typicalDepartureTimeUtc) {
            const [hh, mm] = result.typicalDepartureTimeUtc.split(':').map(Number)
            const now = new Date()
            now.setUTCHours(hh, mm, 0, 0)
            setDepartureTime(now)
          }
        }

        setPendingCallsignStart(true)
      }).catch(() => {
        setCallsignError('Unable to search flights. Please try again.')
      })
    }
  }, [airports, airportsIcao])

  // Auto-calculate flight once URL state is ready
  useEffect(() => {
    if (!pendingUrlFlight) return
    if (!departureCode || !arrivalCode || !departureAirport || !arrivalAirport) return

    setPendingUrlFlight(false)
    calculateFlight()
  }, [pendingUrlFlight, departureCode, arrivalCode, departureAirport, arrivalAirport])

  // Auto-start callsign flight from URL deep-link
  useEffect(() => {
    if (!pendingCallsignStart) return
    if (!callsignSearchResult) return
    if (!airportsIcao) return
    setPendingCallsignStart(false)
    handleCallsignStart()
  }, [pendingCallsignStart, callsignSearchResult, airportsIcao])

  // Keep refs in sync with state
  useEffect(() => {
    followPlaneModeRef.current = followPlaneMode
  }, [followPlaneMode])

  useEffect(() => {
    isPlayingRef.current = isPlaying
  }, [isPlaying])

  useEffect(() => {
    autoRotateRef.current = autoRotate
  }, [autoRotate])

  // Mobile detection - run once on mount
  useEffect(() => {
    const checkMobile = () => {
      const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
      const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0
      const isSmallScreen = window.innerWidth <= 768
      
      setIsMobile(isMobileDevice || (isTouchDevice && isSmallScreen))

    }
    
    checkMobile()
    window.addEventListener('resize', checkMobile)
    
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  // City names in other languages, for the airport search. They wait for the globe, so the
  // first view doesn't get slower; until then cities are found by the names they are shown with.
  useEffect(() => {
    if (isLoading) return
    loadingRef.current.delete('globe')
    fetch('/city-names.json')
      .then(res => res.json())
      .then(setCityNames)
      .catch(err => {
        console.error('Error loading city names:', err)
        loadingRef.current.delete('names')
      })
  }, [isLoading])

  const airportIndex = useMemo(() => airports && indexAirports(airports, cityNames ?? undefined), [airports, cityNames])
  useEffect(() => {
    if (cityNames) loadingRef.current.delete('names')
  }, [cityNames])

  // The texts of About and Data
  useEffect(() => {
    for (const name of ['about', 'data']) {
      fetch(`/content/${name}.md`)
        .then(res => res.text())
        .then(text => setMenuTexts(texts => ({ ...texts, [name]: text })))
        .catch(err => console.error(`Error loading ${name}.md:`, err))
    }
  }, [])

  useEffect(() => {
    if (!canvasRef.current) return

      // Track texture loading
      let texturesLoaded = 0
      const totalTextures = 2
      
      const checkAllLoaded = () => {
        texturesLoaded++
        if (texturesLoaded >= totalTextures) {
          setTimeout(() => setIsLoading(false), 300)
        }
      }

    // Load airport data from local JSON (built from OurAirports)
    fetch('/airports.json')
    .then(res => res.json())
    .then(data => {
      const airportMap = {}
      data.forEach(a => {
        airportMap[a.iata] = {
          name: a.name,
          city: a.municipality,
          alt: a.alt,
          country: a.country,
          iso: a.iso,
          icao: a.icao,
          lat: a.lat,
          lon: a.lon,
          type: a.type,
          score: a.score,
          scheduled: a.scheduled,
        }
      })
      setAirports(airportMap)

      const airportIcaoMap = {}
      data.forEach(a => {
        for (const code of [a.icao, ...(a.former ?? [])]) {      // also the codes that it had until lately
          if (!code) continue
          airportIcaoMap[code] = {
            name: a.name,
            city: a.municipality,
            country: a.country,
            iso: a.iso,
            iata: a.iata,
            icao: a.icao,
            lat: a.lat,
            lon: a.lon,
            type: a.type,
            score: a.score,
          }
        }
      })
      setAirportsIcao(airportIcaoMap)
    })
    .catch(err => console.error('Error loading airports:', err))

    fetch('/major-airports.json')
      .then(res => res.json())
      .then(setMajorCodes)
      .catch(err => console.error('Error loading major airports:', err))

    // Load airline data from local JSON
    fetch('/airlines.json')
    .then(res => res.json())
    .then(data => {
      setAirlines(data)
    })
    .catch(err => console.error('Error loading airlines:', err))

    // 1. Create the scene
    const scene = new THREE.Scene()
    scene.background = skyColorRef.current.clone()
    scene.userData.skyColor = skyColorRef.current      // for the share card, which shows the whole flight
    const nightColor = new THREE.Color(BG_COLOR_NIGHT)
    sceneRef.current = scene  // Store scene reference

    // 2. Create the camera
    const camera = new THREE.PerspectiveCamera(
      USUAL_FOV,
      window.innerWidth / window.innerHeight,  // aspect ratio
      0.01,  // near clipping plane
      1000  // far clipping plane
    )
    camera.position.copy(latLonToVector3(45.464, 9.190, 5))  // over Milan, until a flight takes over
    camera.userData.initialHeight = window.innerHeight
    cameraRef.current = camera 

    // 3. Create the renderer
    const renderer = new THREE.WebGLRenderer({
      canvas: canvasRef.current,
      antialias: true  // smooth edges
    })
    rendererRef.current = renderer
    const width = window.innerWidth;
    const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.localClippingEnabled = true  // Enable clipping

    // Add orbit controls for mouse/touch interaction
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.05
    controls.rotateSpeed = rotateSpeedFrom(HOME_DISTANCE)
    controlsRef.current = controls
    controls.minDistance = 3
    controls.maxDistance = HOME_DISTANCE
    controls.enableZoom = false
    controls.enablePan = false
    controls.autoRotate = true
    controls.autoRotateSpeed = -0.1
    
    // Touch controls
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN
    }

    // 4. Create a sphere (our Earth)
    const geometry = new THREE.SphereGeometry(2, 96, 96)

    // The maps of the globe, each in one channel: hence the .r and .rrr below. They are unpacked in this order
    const earthTexture = loadMap(renderer, ['/earth-texture.webp'], checkAllLoaded)
    const oceanMaskTexture = loadMap(renderer, ['/ocean-mask.webp'])
    oceanMaskTextureRef.current = oceanMaskTexture      // now: the switch of Paper Mode may need it before it has loaded
    const ice = createIce({ renderer, oceanMask: oceanMaskTexture })
    iceRef.current = ice

    // The heights (scripts/build-relief.py): an AVIF, which is the cleanest for its weight, or a JPEG where the browser can't read one.
    // Some graphics cards can't hold the large one: it would be made as small as that of the phones after all
    const reliefFile = isMobile || renderer.capabilities.maxTextureSize < 16384 ? '/earth-relief-mobile' : '/earth-relief'
    const bumpTexture = loadMap(renderer, [`${reliefFile}.avif`, `${reliefFile}.jpg`], () => loadingRef.current.delete('relief'), isMobile)

    const reliefUniforms = { uRelief: { value: 0 }, uReliefSun: { value: new THREE.Vector3(1, 0, 0) }, uReliefMoon: { value: new THREE.Vector3(-1, 0, 0) }, uMoonlight: { value: 0 } }
    const material = new THREE.MeshStandardMaterial({
      map: earthTexture,
      roughness: 0.9,
      metalness: 0.0,
      bumpMap: bumpTexture,
      bumpScale: 7,
    })

    material.onBeforeCompile = (shader) => {
      shader.uniforms.oceanMask = { value: oceanMaskTexture }
      shader.uniforms.elevationMap = { value: bumpTexture }

      oceanShaderUniformsRef.current = shader.uniforms

      shader.fragmentShader = shader.fragmentShader.replace(
        'void main() {',
        `uniform sampler2D oceanMask;
uniform sampler2D elevationMap;
void main() {`
      )

      // The height map isn't the height itself: three.js reads it through heightOf as well, for the relief seen from afar
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <bumpmap_pars_fragment>',
        HEIGHT_OF + THREE.ShaderChunk.bumpmap_pars_fragment.replace(/texture2D\( bumpMap, ([^)]+) \)\.x/g, 'heightOf( texture2D( bumpMap, $1 ).x )')
      )

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `float oceanFactor = texture2D(oceanMask, vMapUv).r;
diffuseColor.rgb *= mix(texture2D(map, vMapUv).r, 1.0, oceanFactor);      // the map has lakes in a grey of their own: they take the colour of the sea
float elevation = min(1.0, heightOf(texture2D(elevationMap, vMapUv).r));

// Ocean tint
vec3 tinted = diffuseColor.rgb;
tinted.r -= 0.07;
tinted.g -= 0.04;
tinted.b += 0.02;
diffuseColor.rgb = mix(diffuseColor.rgb, tinted, oceanFactor);

// Land elevation color ramp: light green (low) to dark brown (high)
float landFactor = 1.0 - oceanFactor;
float elevGrey = mix(0.55, 1.0, elevation);
vec3 elevColor = vec3(elevGrey);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * elevColor, landFactor * 0.2);`
      )

      addRelief(shader, reliefUniforms, isMobile ? 9 : 16)
      ice.addTo(shader)
    }

    const sphere = new THREE.Mesh(geometry, material)
    sphere.name = 'earth-sphere'
    scene.add(sphere)

    earthMaterialRef.current = material  // Store reference

    // Load plane icon
    const planeTexture = new THREE.TextureLoader().load('/plane-icon.svg', checkAllLoaded)
    const planeBWTexture = new THREE.TextureLoader().load('/plane-icon-bw.svg')

    // Create nav light glow texture (radial gradient on canvas)
    const navGlowCanvas = document.createElement('canvas')
    navGlowCanvas.width = 64
    navGlowCanvas.height = 64
    const ctx = navGlowCanvas.getContext('2d')
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.15, 'rgba(255,255,255,0.6)')
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.15)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 64)
    const navGlowTexture = new THREE.CanvasTexture(navGlowCanvas)

    // The glow of the air, and in Paper Mode a soft edge
    const air = createAir()
    scene.add(air)
    airRef.current = air

    // The moon, for the flights
    const moon = createMoon(oceanMaskTexture, texture => renderer.initTexture(texture), ice.uniforms)
    scene.add(moon.group)
    const glowGeometry = new THREE.SphereGeometry(2.05, 64, 64)
    const glowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        share: { value: 0 }
      },
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float share;
        varying vec3 vNormal;
        void main() {
          float intensity = pow(0.6 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.0);
          gl_FragColor = vec4(vec3(0.5), 1.0) * intensity * share;
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false
    })
    const atmosphereGlow = new THREE.Mesh(glowGeometry, glowMaterial)
    atmosphereGlow.renderOrder = -2  // the globe's shading first, then the aurora (-1), then everything drawn on the globe
    scene.add(atmosphereGlow)

    // Calculate initial sun position
    const initialTime = new Date()

    // Get subsolar point (where sun is directly overhead)
    const subsolar = getSubsolarPoint(initialTime)
    const subsolarLongitude = subsolar.longitude
    const subsolarLatitude = subsolar.latitude

    // Convert subsolar point to 3D direction
    const phi = (90 - subsolarLatitude) * (Math.PI / 180)
    const theta = (subsolarLongitude + 180) * (Math.PI / 180)

    const sunDirection = new THREE.Vector3(
      -Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta)
    )


    // Add ambient light (soft overall illumination)
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.3)
    scene.add(ambientLight)
    ambientLightRef.current = ambientLight

    // Add directional light positioned as the sun
    const sunLight = new THREE.DirectionalLight(0xffffff, 1.2)
    sunLight.position.copy(sunDirection.clone().multiplyScalar(10))
    scene.add(sunLight)

    // Create twilight gradient overlay with custom shader
    const twilightGeometry = new THREE.SphereGeometry(2.003, 128, 128)
    const twilightMaterial = new THREE.ShaderMaterial({
      uniforms: {
        sunDirection: { value: sunDirection.clone().normalize() },
        sunDeclination: { value: 0.0 },
        overlayIntensity: { value: 0.65 }
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vToEye;
        
        void main() {
          // Calculate world space normal
          vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
          vToEye = cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 sunDirection;
        uniform float sunDeclination;
        uniform float overlayIntensity;
        varying vec3 vWorldNormal;
        varying vec3 vToEye;
        
        void main() {
          // Calculate angle between surface normal and sun direction in world space
          vec3 normal = normalize(vWorldNormal);
          float sunAngle = dot(normal, sunDirection);
          
          // Convert to degrees
          float angleDeg = acos(clamp(sunAngle, -1.0, 1.0)) * 180.0 / 3.14159;
          
          // Calculate latitude from the world normal
          float latitude = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159;
          float absLatitude = abs(latitude);
          
          // Calculate twilight width based on latitude AND solar declination
          // The sun's path relative to horizon depends on both observer latitude and sun's declination
          
          // Base twilight width (astronomical: sun from 0° to 18° below horizon)
          float baseTwilightAngle = 18.0;
          
          // Calculate the angular speed of sunset/sunrise
          // This depends on the angle between the sun's path and the horizon
          // At equator during equinox: sun drops perpendicular (fast)
          // At poles or when sun path is oblique: sun drops at shallow angle (slow)
          
          // Latitude effect: higher latitude = more oblique sun path
          float latitudeFactor = cos(absLatitude * 3.14159 / 180.0);
          
          // Declination effect: when sun declination differs from latitude, path is more oblique
          float declinationDiff = abs(latitude - sunDeclination);
          float declinationFactor = 1.0 + (declinationDiff / 90.0) * 0.5;
          
          // Reduce latitude effect by using a smaller multiplier
          float latitudeEffect = mix(1.0, 1.4, 1.0 - latitudeFactor);
          float obliquityFactor = latitudeEffect * declinationFactor;
          
          // Calculate effective twilight width with reduced base angle
          float twilightWidth = (baseTwilightAngle * 0.7) * obliquityFactor;
          
          // Clamp to tighter, more reasonable values
          twilightWidth = clamp(twilightWidth, 12.0, 28.0);
          
          // Apply the twilight zone centered at 90°
          float transitionStart = 90.0 - twilightWidth * 0.5;
          float transitionEnd = 90.0 + twilightWidth * 0.5;
          
          float darkness = 0.0;
          
          if (angleDeg >= transitionEnd) {
            // Full night
            darkness = 1.0;
          } else if (angleDeg <= transitionStart) {
            // Full day
            darkness = 0.0;
          } else {
            // Smooth transition from day to night
            float t = (angleDeg - transitionStart) / (transitionEnd - transitionStart);
            darkness = smoothstep(0.0, 1.0, t);
            darkness = pow(darkness, 1.5);
          }
          
          // Add subtle dithering to reduce banding artifacts
          float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          dither = (dither - 0.5) * 0.01; // Very subtle noise

          // Output black with calculated opacity and dithering
          float finalDarkness = clamp(darkness * overlayIntensity + dither, 0.0, 1.0);

          // This sphere is a little larger than the globe: nothing where it sticks out, or the
          // moonlit night would have a black edge
          finalDarkness *= smoothstep(0.045, 0.055, dot(normal, normalize(vToEye)));
          gl_FragColor = vec4(0.0, 0.0, 0.0, finalDarkness);
        }
      `,
      transparent: true,
      side: THREE.FrontSide,
      depthWrite: false
    })

    const twilightSphere = new THREE.Mesh(twilightGeometry, twilightMaterial)
    twilightSphere.renderOrder = -2
    scene.add(twilightSphere)
    twilightSphereRef.current = twilightSphere

    // The moon's shadow and the path of totality. They draw only around the time of an eclipse
    const eclipseLayer = isEclipseLayerSupported(renderer) ? createEclipseLayer() : null
    if (eclipseLayer) {
      eclipseLayer.setPaper(isBWModeRef.current ? 1 : 0)
      scene.add(eclipseLayer.group)
      eclipseLayerRef.current = eclipseLayer
    }

    // Aurora oval. Its data loads on its own, so it never holds up the rest of the page
    let isDisposed = false
    loadAuroraTables()
      .then(() => {
        if (isDisposed) return
        const auroraOval = createAuroraOval({ renderer, steps: window.innerWidth <= 600 ? 18 : 28 })
        auroraOval.setPaper(isBWModeRef.current)
        auroraOval.mesh.renderOrder = -1
        scene.add(auroraOval.mesh)
        auroraOvalRef.current = auroraOval
        auroraOval.setOpacity(0)
        renderer.compile(auroraOval.mesh, camera, scene)      // now, not when the camera goes down to the plane
        animateValue(0, 1, opacity => setOval({ opacity }))
        loadingRef.current.delete('aurora')
      })
      .catch(err => {
        console.error('Error loading aurora data:', err)
        loadingRef.current.delete('aurora')
      })

    // The middle of the flight sets the time of year, so it can't jump on the way
    function updateAurora(time, sunDirection, seasonTime = time) {
      const auroraOval = auroraOvalRef.current
      if (!auroraOval) return
      const { previous, current, mix } = auroraActivityRef.current
      const kpOf = (activity) => activity?.series ? kpAt(activity.series, time.getTime()) : medianKp(seasonTime.getTime())
      const kp = mix < 1 ? kpOf(previous) + (kpOf(current) - kpOf(previous)) * mix : kpOf(current)
      auroraOval.setSeason(seasonTime.getTime(), kp)
      auroraOval.setTime(time.getTime(), sunDirection)
    }

    // Create twilight boundary lines - separate for day and night sides

    // Helper to create a Line2 with given material properties
    const createTwilightLine = (color, opacity, linewidth, dashed = false, dashSize = 0, gapSize = 0, depthWrite = true) => {
      const material = new LineMaterial({
        color: color,
        opacity: opacity,
        transparent: true,
        linewidth: linewidth,
        dashed: dashed,
        dashSize: dashSize,
        gapSize: gapSize,
        dashScale: 1,
        worldUnits: false,
        depthWrite: depthWrite
      })
      
      const geometry = new LineGeometry()
      const line = new Line2(geometry, material)
      line.visible = false
      line.renderOrder = 10
      return line
    }

    // Terminator lines (solid) - with depthWrite disabled
    const terminatorLineDay = createTwilightLine(0xd8e8f8, 0.6, 1, false, 0, 0, false)  // Last param = depthWrite false
    scene.add(terminatorLineDay)

    const terminatorLineNight = createTwilightLine(0xd8e8f8, 0.6, 1, false, 0, 0, false)  // Last param = depthWrite false
    scene.add(terminatorLineNight)

    // Civil twilight lines (dashed)
    const civilLineDay = createTwilightLine(0xb8d8f0, 0.4, 1, true, 0.025, 0.025)  // dashed
    scene.add(civilLineDay)

    const civilLineNight = createTwilightLine(0xb8d8f0, 0.4, 1, true, 0.025, 0.025)
    scene.add(civilLineNight)

    // Nautical twilight lines (dotted - small gaps)
    const nauticalLineDay = createTwilightLine(0x8ab8e0, 0.4, 2, true, 0.003, 0.03)  // dotted
    scene.add(nauticalLineDay)

    const nauticalLineNight = createTwilightLine(0x8ab8e0, 0.4, 2, true, 0.003, 0.03)
    scene.add(nauticalLineNight)

    // Astronomical twilight lines (dotted - large gaps)
    const astronomicalLineDay = createTwilightLine(0x6a9fd0, 0.4, 1.8, true, 0.005, 0.015)  // dotted
    scene.add(astronomicalLineDay)

    const astronomicalLineNight = createTwilightLine(0x6a9fd0, 0.4, 1.8, true, 0.005, 0.015)
    scene.add(astronomicalLineNight)

    twilightLinesRef.current = {
      terminatorDay: terminatorLineDay,
      terminatorNight: terminatorLineNight,
      civilDay: civilLineDay,
      civilNight: civilLineNight,
      nauticalDay: nauticalLineDay,
      nauticalNight: nauticalLineNight,
      astronomicalDay: astronomicalLineDay,
      astronomicalNight: astronomicalLineNight
    }

    // Store references for updating
    const sceneRefs = {
      sunLight,
      twilightMaterial
    }

    const skyClock = createSkyClock()
    let ovalShown = 1      // 0 to 1, without what the camera's height takes away

    // Lights the globe for the moment on show. seasonTime sets the time of year of the aurora and of the sea ice
    // 0 when the whole globe is seen, 1 beside a plane. The opening comes in over the flight that was searched
    const getCloseness = () => opening.closeness + searched.closeness * (1 - opening.strength)

    // Returns that moment: it takes a while to get there when another one is wanted
    function updateSun(source, time, seasonTime, elapsed, moveMs) {
      const sky = skyClock.at(source, time, seasonTime, elapsed, moveMs)
      const phi = (90 - sky.latitude) * (Math.PI / 180)
      const theta = (sky.longitude + 180) * (Math.PI / 180)

      const sunDirection = new THREE.Vector3(
        -Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta)
      )
      
      // Update light position
      sceneRefs.sunLight.position.copy(sunDirection).multiplyScalar(10)
      
      // Update twilight shader
      sceneRefs.twilightMaterial.uniforms.sunDirection.value.copy(sunDirection)
      sceneRefs.twilightMaterial.uniforms.sunDeclination.value = sky.latitude

      // Update twilight boundary lines
      updateTwilightLines(sunDirection, sky.ms, sky.latitude)

      air.material.uniforms.uSun.value.copy(sunDirection)
      reliefUniforms.uReliefSun.value.copy(sunDirection)

      // The oval is part of the sky while a flight plays, dimmed beside the plane, or it would fill the
      // picture. It goes when the plane has landed: there the strokes along the path tell of the aurora
      const wanted = (opening.isOver ? searched : opening).isTold ? 0 : 1
      ovalShown += (wanted - ovalShown) * (1 - Math.exp(-elapsed / 350))
      if (Math.abs(wanted - ovalShown) < 0.004) ovalShown = wanted
      const share = sky.aurora * ovalShown * (1 - 0.45 * getCloseness())
      if (auroraFadeRef.current.share !== share) setOval({ share })
      updateAurora(new Date(sky.ms), sunDirection, new Date(sky.season))

      ice.update(sky.season, elapsed)
      material.iceVersion = ice.version  // so that sceneWatcher notices when the ice changes
      eclipseLayer?.update(new Date(sky.ms), sunDirection, sky.latitude)
      return sky.ms
    }

    // The flight that plays until something is searched, and the ones that are searched. They share
    // everything but the camera's place when the whole globe is seen: see flightScene.js
    const cameraView = createCameraView(camera)
    const globeCamera = createGlobeCamera(camera, controls, distance => {
      controls.rotateSpeed = rotateSpeedFrom(distance)
      targetBumpScaleRef.current = bumpFromRadius(distance)
      if (!isBWModeRef.current) material.bumpScale = targetBumpScaleRef.current
    })
    globeCameraRef.current = globeCamera
    const forFlights = {
      planeTexture,
      planePaperTexture: planeBWTexture,
      glowTexture: navGlowTexture,
      warmUp: (thing) => thing.isTexture ? renderer.initTexture(thing) : renderer.compile(thing, camera, scene),
    }
    const opening = createOpeningFlight({ ...forFlights, camera, globeCamera, home: HOME_DISTANCE, seeAurora: seeAuroraAlong, isStill: isMotionReduced() })
    const searched = createSearchedFlight({ ...forFlights, camera, globeCamera, isStill: isMotionReduced() })
    scene.add(opening.group, searched.group)
    for (const group of [opening.group, moon.group, atmosphereGlow]) renderer.compile(group, camera, scene)      // now, not when the plane, the moon or the edge of Paper Mode first appears
    openingRef.current = opening
    searchedRef.current = searched
    if (isOpening) opening.begin(true)

    // A path that has been flown can be explored with the pointer, or with a finger that is put down on it
    const explorer = createPathExplorer(), tipPlace = createTipPlace()
    let isExploring = false, exploredWith = 'mouse', hintFor = null, hintSince = 0, lastTip = '', lastLight = '', unexploredFor = Infinity, isFolded = false
    const clear = { above: 0, below: 0 }
    const onTouchPath = ({ clientX, clientY, pointerType, target }) => {
      exploredWith = pointerType === 'mouse' ? 'mouse' : 'touch'
      if (exploredWith === 'mouse' || target !== renderer.domElement) return
      isExploring = explorer.isNear({ x: clientX, y: clientY }, 'touch')
      controls.enabled = !isExploring
      explorer.point(isExploring ? { x: clientX, y: clientY } : null, 'touch')
    }
    const onMoveOnPath = ({ clientX, clientY }) => { if (isExploring) explorer.point({ x: clientX, y: clientY }, 'touch') }
    const onLeavePath = () => { isExploring = false; controls.enabled = true }
    window.addEventListener('pointerdown', onTouchPath, { capture: true })
    window.addEventListener('pointermove', onMoveOnPath)
    for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, onLeavePath)

    /** Every frame: the light on the path, the tip, and the hint that they are there. */
    const explorePath = (ms, { width, height }) => {
      const flown = searched.isTold && searched.isOver && opening.isOver && !isPlayingRef.current && !isScrubbingRef.current && !globeCamera.isMoving ? searched.route : null
      camera.updateMatrixWorld()
      const spot = explorer.update(ms, flown, camera, { width, height }), tip = pathTipRef.current, hint = pathHintRef.current
      if (!tip) return

      const { u, lit, spread } = explorer.light, light = `${u.toFixed(5)} ${lit.toFixed(3)} ${spread.toFixed(3)}`
      if (light !== lastLight) {
        lastLight = light
        searched.flight?.light(u, lit, spread)
        needsDraw = true
      }

      if (flown && hintFor !== flown) { hintFor = flown; hintSince = 0 }
      hintSince = spot ? Infinity : hintSince + ms
      const isHinted = flown !== null && hintSince > 900 && hintSince < 9000
      hint.classList.toggle('visible', isHinted)
      if (isHinted) {
        const { x, y } = explorer.spotOf(0.5)
        hint.style.transform = `translate(${x.toFixed(1)}px, ${(y + 30).toFixed(1)}px) translateX(-50%)`
      }

      // The figures of the playback panel leave the stage to the tip, and come back a little after it has gone
      unexploredFor = spot ? 0 : unexploredFor + ms
      if (isFolded !== unexploredFor < 700) setIsPathExplored(isFolded = !isFolded)
      if (!spot) {
        tipPlace.leave()
        if (lastTip) { lastTip = ''; setPathReading(null) }
        return
      }
      // Only what is drawn there: nothing of a layer that is switched off
      const along = { moon: moonShownRef.current > 0.5 ? alongPathRef.current.moon : null, aurora: auroraShownRef.current > 0.5 ? alongPathRef.current.aurora : null, eclipse: alongPathRef.current.eclipse }
      const key = `${spot.u.toFixed(5)} ${spot.isRightAbove} ${!!along.moon} ${!!along.aurora}`
      if (key !== lastTip) {
        lastTip = key
        const reading = readPath(flown, spot.u, along), { moon, aurora } = reading
        setPathReading(reading)
        // Clear of the moon's line and of the strokes on that side
        clear.above = clear.below = 4
        if (moon) clear[(moon.side === 'right') === spot.isRightAbove ? 'above' : 'below'] = 16
        if (aurora) { const side = aurora.isRight === spot.isRightAbove ? 'above' : 'below'; clear[side] = Math.max(clear[side], 10 + 34 * aurora.chance) }
      }
      tip.style.transform = tipPlace.update(ms, { ...spot, clear }, explorer.pointer, { width: tip.offsetWidth, height: tip.offsetHeight }, { width, height, top: panelBottomRef.current + 12 }, exploredWith)
    }

    // Touching the globe ends the opening flights. Turning it leaves the plane, while the flight goes on
    let touchedAt = null, isTurningGlobe = false
    const onPointerDown = ({ clientX, clientY, pointerType, button }) => {
      if (isExploring) return
      // A click chooses the airport under the mouse. A tap does once its name is there, but the one that ends the opening flights does only that
      const code = majorAirportsRef.current?.canChoose ? majorAirportsRef.current.pointed : null
      const isTap = pointerType === 'touch' && opening.isOver
      const choose = () => isTap ? majorAirportsRef.current?.tap({ x: clientX, y: clientY }) : code
      touchedAt = { clientX, clientY, far: pointerType === 'mouse' ? 4 : 8, choose: button === 0 ? choose : null }
      setIsOpening(false)
    }
    const onPointerMove = ({ clientX, clientY }) => {
      if (isExploring) return
      if (!touchedAt || Math.hypot(clientX - touchedAt.clientX, clientY - touchedAt.clientY) < touchedAt.far) return
      touchedAt = null
      isTurningGlobe = true
      majorAirportsRef.current?.point(null)
      explorer.point(null)
      globeCamera.letGo()
      if (searched.leavePlane()) setFollowPlaneMode(false)
    }
    const onPointerUp = ({ type }) => {
      const code = type === 'pointerup' && touchedAt?.choose?.()
      touchedAt = null
      isTurningGlobe = false
      if (code) chooseAirportRef.current(code)
    }
    const onMouseOver = ({ clientX, clientY, pointerType }) => {
      if (pointerType === 'touch' || isTurningGlobe) return
      const place = { x: clientX, y: clientY }
      explorer.point(place)
      majorAirportsRef.current?.point(explorer.isNear(place) ? null : place)
    }
    const onMouseOut = ({ pointerType }) => {
      if (pointerType === 'touch') return
      majorAirportsRef.current?.point(null)
      explorer.point(null)
    }
    renderer.domElement.addEventListener('pointermove', onMouseOver)
    renderer.domElement.addEventListener('pointerleave', onMouseOut)
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, onPointerUp)

    let loadedAt = null
    let openingDeparture = null
    const room = { top: null, bottom: null }      // between the search and the playback panels
    let lastNoteUpdate = 0
    let night = 0            // how dark the sky is

    // 5. Animation loop
    const sceneWatcher = createSceneWatcher()
    let frameRequest = null
    let lastFrameTime = 0
    let lastDrawTime = -Infinity
    let lastDrawId = null       // the renderer's own count, to notice drawing done elsewhere
    let lastPanelUpdate = 0
    let needsDraw = true
    const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

    // Reused every frame: never allocate inside animate()
    const _screen = new THREE.Vector2()

    function animate(currentTime) {
      frameRequest = requestAnimationFrame(animate)

      const elapsed = Math.max(0, currentTime - lastFrameTime)
      if (isMobileDevice && elapsed < PHONE_MIN_FRAME_MS) return
      lastFrameTime = currentTime

      const { width, height } = renderer.getSize(_screen)
      loadedAt ??= loadingRef.current.has('globe') ? null : currentTime
      const isReady = loadedAt !== null && (loadingRef.current.size === 0 || currentTime - loadedAt > LOADING_WAIT_MS)

      // Where the panels leave room. They change size at once, and the camera takes its time
      for (const [side, wanted] of [['top', panelBottomRef.current], ['bottom', Math.min(height, playbackTopRef.current)]]) {
        room[side] = room[side] === null ? wanted : room[side] + (wanted - room[side]) * (1 - Math.exp(-elapsed / 350))
      }
      const screen = { width, height, ...room }
      const layers = { moon: moonShownRef.current, aurora: auroraShownRef.current, plane: showPlaneIconRef.current ? 1 : 0 }

      // The flight that was searched. It keeps its own time; the slider and the times follow it, and move it when they are used
      globeCamera.update(elapsed)
      const progress = searched.update(elapsed, {
        progress: animationProgressRef.current,
        isPlaying: isPlayingRef.current,
        isWaiting: !isReady || !opening.isOver,
        isFollowing: followPlaneModeRef.current,
        isTurning: isTurningGlobe,
        isScrubbing: isScrubbingRef.current,
        screen, layers,
      })
      if (progress !== animationProgressRef.current) {
        animationProgressRef.current = progress
        if (progress >= 1 || currentTime - lastPanelUpdate >= PANEL_UPDATE_MS) {
          lastPanelUpdate = currentTime
          setAnimationProgress(progress)
        }
      }
      if (progress >= 1 && isPlayingRef.current && !isScrubbingRef.current) {
        isPlayingRef.current = false
        setIsPlaying(false)
        window.umami?.track('Watched to the end')
      }

      // Light the globe for the opening flight, the flight or the route that was searched, a flight number that was found, or now
      let skyTime
      if (!opening.isEnding) {
        // From one flight to the next the sun takes as long as the globe, and waits for it after a hiccup
        const { departure } = opening
        skyTime = updateSun(`opening ${departure}`, opening.time, departure, Math.min(elapsed, 50), opening.strength === 1 ? opening.turnMs : 1500)
        if (departure !== openingDeparture) {
          openingDeparture = departure
          setOpeningDeparture(departure)
        }
      } else if (searched.isShown) {
        const { route } = searched
        skyTime = updateSun(searched.timeOf, searched.time, searched.flight ? route.leaves + route.lasts / 2 : route.leaves, elapsed)
      } else {
        const time = lookingAtTimeRef.current ?? Date.now()
        skyTime = updateSun(lookingAtTimeRef.current === null ? 'now' : `${time} 0`, time, time, elapsed)
      }

      // The opening flight moves only once everything heavy is in place
      if (!opening.isOver) {
        opening.update(elapsed, !isReady, screen, layers, searched.isOver ? camera : searched.pose)
        if (openingNoteRef.current && currentTime - lastNoteUpdate > 100) {
          lastNoteUpdate = currentTime
          const { title, line } = opening.caption
          const [first, second] = openingNoteRef.current.children
          if (first.textContent !== title) first.textContent = title
          if (second.textContent !== line) second.textContent = line
        }
      }
      const isMoving = opening.isMoving || searched.isMoving, closeness = getCloseness()
      const darkness = opening.darkness + searched.darkness * (1 - opening.strength), { presence } = opening.isOver ? searched : opening
      atmosphereGlow.material.uniforms.share.value = (1 - air.material.uniforms.uOpacity.value) * (1 - opening.strength) * (1 - closeness)
      atmosphereGlow.visible = atmosphereGlow.material.uniforms.share.value > 0
      reliefUniforms.uRelief.value = isBWModeRef.current ? 0 : closeness
      air.material.uniforms.uCloseness.value = closeness
      moon.update(opening.isOver ? skyTime : opening.time, reliefUniforms.uReliefSun.value, presence * moonShownRef.current, closeness, isBWModeRef.current, isMoving ? elapsed : 0)
      for (const uniform of [reliefUniforms.uReliefMoon, air.material.uniforms.uMoon]) uniform.value.copy(moon.direction)
      reliefUniforms.uMoonlight.value = air.material.uniforms.uMoonlight.value = moon.light

      // The sky darkens while the plane is in the night (not in Paper Mode). For a flight that was
      // searched it follows a little behind, so that it never jumps
      night += (darkness - night) * (opening.strength === 1 ? 1 : 1 - Math.exp(-elapsed / 500))
      if (Math.abs(darkness - night) < 0.002) night = darkness
      scene.background.copy(skyColorRef.current).lerp(nightColor, night * air.material.uniforms.uOpacity.value)

      // The major airports, with a name beside the one that is pointed at. The globe waits while there is one
      const majors = majorAirportsRef.current
      majors?.update(elapsed, { width, height, top: panelBottomRef.current }, !opening.isOver ? opening.plan : searched.isShown ? searched.route : null)
      const cursor = majors?.canChoose ? 'pointer' : ''
      if (renderer.domElement.style.cursor !== cursor) renderer.domElement.style.cursor = cursor

      controls.autoRotate = autoRotateRef.current && !majors?.pointed
      controls.update()
      explorePath(elapsed, { width, height })

      // Drawing is the expensive part, so skip it when it would give the same picture.
      // The canvas is also redrawn if something else has drawn on it (the share card).
      const shouldDraw = needsDraw || isMoving
        || renderer.info.render.frame !== lastDrawId
        || currentTime - lastDrawTime >= MAX_IDLE_MS
        || sceneWatcher.hasChanged(scene, camera)
      if (!shouldDraw) return

      if (auroraOvalRef.current?.mesh.visible) auroraOvalRef.current.prepare()
      cameraView.draw(() => renderer.render(scene, camera), width, height, opening.isOver ? searched : opening)
      needsDraw = false
      lastDrawTime = currentTime
      lastDrawId = renderer.info.render.frame
      if (!isMoving) sceneWatcher.remember(scene, camera)
    }
    
    animate(performance.now())

    // For the share card: the whole flight in its colours, and a quiet sky. The next frame puts everything back
    scene.userData.showForCard = (cardCamera, pixel) => {
      searched.showWhole(cardCamera, pixel, { moon: moonShownRef.current, aurora: auroraShownRef.current })
      reliefUniforms.uRelief.value = air.material.uniforms.uCloseness.value = 0
      reliefUniforms.uMoonlight.value = air.material.uniforms.uMoonlight.value = 0
      moon.group.visible = false
      if (auroraOvalRef.current) auroraOvalRef.current.mesh.visible = false
      auroraFadeRef.current.share = null
    }

    // 6. Handle window resize
    function handleResize() {
      const width = window.innerWidth;
      const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      
      // On mobile, use the taller of current or initial height to prevent
      // globe shrinking when keyboard appears (canvas gets clipped instead)
      const initialHeight = camera.userData.initialHeight || height
      const renderHeight = Math.max(height, initialHeight)
      
      camera.aspect = width / renderHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(width, renderHeight);
      needsDraw = true  // resizing clears the canvas

      // Update viewport scale for 3D element sizing
      viewportScaleRef.current = getViewportScale(width)

      // Update Line2 materials resolution
      Object.values(twilightLinesRef.current).forEach(line => {
        if (line && line.material.resolution) {
          line.material.resolution.set(width, height)
        }
      })
    }
    window.addEventListener('resize', handleResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleResize);
    }

    // 7. Cleanup
    return () => {
      cancelAnimationFrame(frameRequest)
      window.removeEventListener('resize', handleResize)
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleResize)
      }
      isDisposed = true
      renderer.domElement.removeEventListener('pointermove', onMouseOver)
      renderer.domElement.removeEventListener('pointerleave', onMouseOut)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onTouchPath, { capture: true })
      window.removeEventListener('pointermove', onMoveOnPath)
      for (const name of ['pointerup', 'pointercancel']) window.removeEventListener(name, onLeavePath)
      for (const name of ['pointerup', 'pointercancel']) window.removeEventListener(name, onPointerUp)
      opening.dispose()
      searched.dispose()
      moon.dispose()
      ice.dispose()
      eclipseLayer?.dispose()
      eclipseLayerRef.current = null
      for (const map of [earthTexture, oceanMaskTexture, bumpTexture]) map.dispose()
      iceRef.current = null
      openingRef.current = searchedRef.current = globeCameraRef.current = null
      auroraOvalRef.current?.dispose()
      auroraOvalRef.current = null
      renderer.dispose()
      rendererRef.current = null
    }
  }, [])

    // Take the flight off the globe and forget it
    const clearFlight = () => {
      searchedRef.current?.clear()
      setFlightPath(null)
      setFlightResults(null)
      setIsPanelCollapsed(false)
      setAnimationProgress(0)
      animationProgressRef.current = 0
      setIsPlaying(false)
      moveOutToHome()
    }

    // Back to where the whole globe is in view, with north up
    const moveOutToHome = () => {
      if (cameraRef.current) globeCameraRef.current?.goTo(viewFrom(cameraRef.current.position, { distance: HOME_DISTANCE }), 1000)
    }

    // A flight is for its two airports and its moment: when one of them is edited it goes, and the
    // globe shows the estimated route again, in the light and the ice of the day now chosen
    useEffect(() => {
      if (flightPath || flightResults) clearFlight()
    }, [searchEditing])
    useEffect(() => {
      if (flightPath && flightDataRef.current.departureTime.getTime() !== departureTime.getTime()) clearFlight()
    }, [departureTime])

    // The search panel changes shape as it opens and closes. On phones the closed one has another place, so it fades out and in again there
    const foldPanel = (isFolded) => {
      const fold = () => {
        setIsPanelCollapsed(isFolded)
        setIsPanelFading(false)
      }
      clearTimeout(foldTimerRef.current)
      if (!window.matchMedia('(max-width: 600px)').matches) return fold()
      setIsPanelFading(true)
      foldTimerRef.current = setTimeout(fold, PANEL_FADE_MS)
    }

    // The logo: back to how the site opens, with an empty panel and the whole globe turning.
    // Layers and Paper Mode stay as they are.
    const resetToHome = () => {
      navigate('/')
      clearFlight()
      setDepartureCode('')
      setDepartureAirport(null)
      setArrivalCode('')
      setArrivalAirport(null)
      setDepartureTime(new Date())
      setSearchMode('route')
      setCallsignInput('')
      setCallsignSearchResult(null)
      setCallsignError(null)
      setRouteFlightError(null)
      setPanelKey(key => key + 1)
      setAutoRotate(true)
      setIsOpening(true)
    }

    // A click on the name of the opening flight searches it: its airports and its take-off go into the Route panel
    const searchOpeningFlight = () => {
      const { from, to, departure } = openingRef.current?.plan ?? {}
      if (!airports?.[from?.code] || !airports[to?.code]) return
      setSearchMode('route')
      setCallsignInput('')
      setCallsignError(null)
      setRouteFlightError(null)
      setDepartureCode(from.code)
      setDepartureAirport(airports[from.code])
      setArrivalCode(to.code)
      setArrivalAirport(airports[to.code])
      setDepartureTime(new Date(departure))
      setIsPanelCollapsed(false)
    }

    // The opening flight: from loading, or from a click on the logo, until something is searched
    const isSearching = !!(departureAirport || arrivalAirport || callsignSearchResult || flightPath)
    const isReadingGlobe = showTimezones || showFirRegions  // pointing at a zone needs the usual view
    if (isOpening && (isSearching || isReadingGlobe)) setIsOpening(false)

    // The estimated route goes on the globe as soon as both airports are in: it costs nothing.
    // Real flights, and the light along the way, wait for Start.
    const canPreview = searchMode === 'route' && !!departureAirport && !!arrivalAirport && departureCode !== arrivalCode
      && !flightPath && !pendingUrlFlight && !pendingCallsignStart
    const estimateRoute = () => layOut({ from: { ...departureAirport, code: departureCode }, to: { ...arrivalAirport, code: arrivalCode }, departure: departureTime })

    useEffect(() => {
      const opening = openingRef.current
      if (!opening) return
      if (isOpening) {
        if (opening.isEnding) opening.begin(false, { ...screenSize(), top: searchPanelBottom() })
        return
      }
      if (opening.isEnding) return
      // To the route just searched or above the city just chosen, or else it stays where the flight is
      const city = departureAirport ?? arrivalAirport
      opening.end(canPreview ? viewOfRoute(estimateRoute(), screenSize()) : city ? viewOfCity(city, HOME_DISTANCE) : undefined)
    }, [isOpening])

    // What the Share link is for: the flight on the globe, the route that has been entered, or else the site.
    // The address of the page isn't enough: before Start it still belongs to what was there before
    const hasRoute = !!flightPath || canPreview
    const sharedRoute = flightResults?.route ?? { from: departureAirport, to: arrivalAirport }      // the search panel can be empty again
    const shared = {
      path: flightPath ? undefined : canPreview ? buildRoutePath(departureCode, arrivalCode, departureTime) : '/',
      title: hasRoute ? `${sharedRoute.from?.city ?? departureCode} to ${sharedRoute.to?.city ?? arrivalCode} · Lightpath` : 'Lightpath',
    }
    useEffect(() => {
      if (!canPreview || !searchedRef.current) return
      const route = estimateRoute()
      searchedRef.current.look(route, { view: viewOfRoute(route, screenSize()), viewportScale: viewportScaleRef.current })
      return () => { if (!searchedRef.current?.flight) searchedRef.current?.clear() }
    }, [canPreview, departureAirport, arrivalAirport, departureCode, arrivalCode, departureTime])
    useEffect(() => {
      if (!canPreview) return
      globeCameraRef.current?.goTo(viewOfRoute(estimateRoute(), screenSize()))
      setAutoRotate(false)
    }, [canPreview, departureAirport, arrivalAirport, departureCode, arrivalCode])

    // When the route goes without a flight taking its place, the globe goes back to turning
    const hadPreviewRef = useRef(false)
    useEffect(() => {
      if (hadPreviewRef.current && !canPreview && !flightPath) {
        moveOutToHome()
        setAutoRotate(true)
      }
      hadPreviewRef.current = canPreview
    }, [canPreview, flightPath])

    // A flight number that was found has a day too, but no route on the globe before Start
    const isLookingAtFlight = searchMode === 'callsign' && !!callsignSearchResult
    useEffect(() => {
      lookingAtTimeRef.current = isLookingAtFlight ? departureTime.getTime() : null
    }, [isLookingAtFlight, departureTime])

    useEffect(() => {
      const wrapper = document.querySelector('.flight-input-wrapper')
      const measure = () => { panelBottomRef.current = searchPanelBottom() }
      const observer = new ResizeObserver(measure)
      observer.observe(wrapper)
      window.addEventListener('resize', measure)
      measure()
      return () => {
        observer.disconnect()
        window.removeEventListener('resize', measure)
      }
    }, [panelKey])

    useEffect(() => {
      const panel = document.querySelector('.playback-panel')
      const measure = () => { playbackTopRef.current = flightResults ? panel.offsetTop : Infinity }
      const observer = new ResizeObserver(measure)
      observer.observe(panel)
      window.addEventListener('resize', measure)
      measure()
      return () => {
        observer.disconnect()
        window.removeEventListener('resize', measure)
      }
    }, [flightResults])

    // Fades a layer out, then removes it. It gives up its name at once, so that a quick
    // second click finds the layer that replaced it, not the one already on its way out
    const removeLayer = (name, opacity) => {
      const layer = sceneRef.current.getObjectByName(name)
      if (!layer) return
      layer.name = ''
      animateValue(opacity, 0, (v) => {
        layer.traverse((child) => {
          if (child.material) child.material.opacity = v
        })
      }, () => {
        layer.removeFromParent()
        layer.traverse((child) => {
          if (child.geometry) child.geometry.dispose()
          if (child.material) child.material.dispose()
        })
      })
    }

    // Effect to show/hide all airports
    useEffect(() => {
      if (!sceneRef.current || !airports) return
      
      removeLayer('airportDots', 0.8)

      if (!showAirports) return
      
      // Create points for all airports
      const positions = []
      const colors = []
      const airportList = Object.values(airports)

      airportList.forEach(airport => {
        const pos = latLonToVector3(airport.lat, airport.lon, 2.005)
        positions.push(pos.x, pos.y, pos.z)
        const bright = airport.type === 'large'
        const c = isBWMode ? 0 : (bright ? 1 : 0.55)
        colors.push(c, c, c)
      })

      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      
      // Create circular texture for round dots
      const canvas = document.createElement('canvas')
      canvas.width = 32
      canvas.height = 32
      const ctx = canvas.getContext('2d')
      ctx.beginPath()
      ctx.arc(16, 16, 14, 0, Math.PI * 2)
      ctx.fillStyle = 'white'
      ctx.fill()
      const circleTexture = new THREE.CanvasTexture(canvas)
      const isCoarse = !isMobile && rendererRef.current.getPixelRatio() < 2      // a screen that isn't Retina
      if (isMobile || isCoarse) {
        // So small, the smaller copies of the circle that the texture keeps are too faint to be drawn at all
        circleTexture.generateMipmaps = false
        circleTexture.minFilter = THREE.LinearFilter
      }

      const size = (isBWMode ? 2.5 : 2.3) * (isMobile ? 0.55 : 1)      // on a phone the globe is half as large, and so are they
      const material = new THREE.PointsMaterial({
        vertexColors: true,
        size: size * (isCoarse ? 0.8 : 1),      // without those copies they come out larger: this is as on Retina
        sizeAttenuation: false,
        transparent: true,
        opacity: 0,  // Start invisible
        map: circleTexture,
        alphaMap: circleTexture,
        alphaTest: 0.5
      })

      const points = new THREE.Points(geometry, material)
      points.name = 'airportDots'
      points.userData.cardSize = size * (isCoarse ? 0.9 : 1)      // and this is as on a card made on Retina
      sceneRef.current.add(points)

      // Fade in animation
      animateValue(0, 0.8, (v) => {
        material.opacity = v
      })
      
    }, [showAirports, airports, isBWMode, isMobile])

    // The major airports: larger dots over these, that can be pointed at and clicked
    useEffect(() => {
      if (!sceneRef.current || !airports || !majorCodes) return
      const majors = createMajorAirports(majorCodes.filter(code => airports[code]).map(code => ({ code, ...airports[code] })), { isPhone: isMobile })
      majors.setPaper(isBWModeRef.current ? 1 : 0)
      sceneRef.current.add(majors.group)
      majorAirportsRef.current = majors
      return () => {
        majorAirportsRef.current = null
        majors.dispose()
      }
    }, [airports, majorCodes, isMobile])
    useEffect(() => {
      majorAirportsRef.current?.setShown(showAirports)
    }, [showAirports, airports, majorCodes, isMobile])

    // One that is clicked goes into the field that is empty, From first. Once both are in, a click does nothing
    const nextField = !departureAirport ? 'departure' : !arrivalAirport ? 'arrival' : null
    useEffect(() => {
      const only = searchMode !== 'route' || !departureAirport === !arrivalAirport ? null
        : departureAirport ? { ...departureAirport, code: departureCode } : { ...arrivalAirport, code: arrivalCode }
      majorAirportsRef.current?.setSearch({ chosen: only, next: nextField })
    }, [searchMode, departureAirport, arrivalAirport, departureCode, arrivalCode, nextField, airports, majorCodes, isMobile])
    useEffect(() => {
      chooseAirportRef.current = (code) => {
        if (!nextField || code === departureCode || code === arrivalCode) return
        setSearchMode('route')
        setCallsignError(null)
        setRouteFlightError(null)
        if (nextField === 'departure') {
          setDepartureCode(code)
          setDepartureAirport(airports[code])
        } else {
          setArrivalCode(code)
          setArrivalAirport(airports[code])
        }
        if (departureAirport || arrivalAirport) setIsPanelCollapsed(false)      // both are in now, and Start is there
      }
    }, [nextField, airports, departureAirport, arrivalAirport, departureCode, arrivalCode])

    // Effect to show/hide graticule
    useEffect(() => {
      if (!sceneRef.current) return
      
      removeLayer('graticule', 0.2)

      if (!showGraticule) return

      let isWanted = true  // the file can arrive after the layer has been switched off again
      
      // Load and render graticule
      fetch('/graticule-10.geojson')
        .then(res => res.json())
        .then(data => {
          if (!isWanted || !sceneRef.current) return
          const graticuleGroup = new THREE.Group()
          graticuleGroup.name = 'graticule'   
          
          // Process each feature (line)
          data.features.forEach(feature => {
            if (feature.geometry.type === 'LineString') {
              const coords = feature.geometry.coordinates
              const points = coords.map(coord => 
                latLonToVector3(coord[1], coord[0], 2.004)
              )
              
              const lineGeometry = new THREE.BufferGeometry().setFromPoints(points)
              const lineMaterial = new THREE.LineBasicMaterial({
                color: isBWModeRef.current ? 0x0f0f0f : 0xffffff,
                transparent: true,
                opacity: 0, // Start invisible for fade-in
                depthTest: true,
                depthWrite: false
              })

              const line = new THREE.Line(lineGeometry, lineMaterial)
              graticuleGroup.add(line)
            } else if (feature.geometry.type === 'MultiLineString') {
              feature.geometry.coordinates.forEach(lineCoords => {
                const points = lineCoords.map(coord =>
                  latLonToVector3(coord[1], coord[0], 2.004)
                )

                const lineGeometry = new THREE.BufferGeometry().setFromPoints(points)
                const lineMaterial = new THREE.LineBasicMaterial({
                  color: isBWModeRef.current ? 0x0f0f0f : 0xffffff,
                  transparent: true,
                  opacity: 0, // Start invisible for fade-in
                  depthTest: true,
                  depthWrite: false
                })
                
                const line = new THREE.Line(lineGeometry, lineMaterial)
                graticuleGroup.add(line)
              })
            }
          })
          
          sceneRef.current.add(graticuleGroup)
          
          // Fade in
          animateValue(0, 0.2, (v) => {
            graticuleGroup.traverse((child) => {
              if (child.material) child.material.opacity = v
            })
          })

        })
        .catch(err => console.error('Error loading graticule:', err))

      return () => { isWanted = false }
    }, [showGraticule])

    // Effect to show/hide timezone boundaries
    useEffect(() => {
      if (tooltipRef.current) tooltipRef.current.style.display = 'none'
      if (!sceneRef.current) return
      
      removeLayer('timezone-boundaries', 0.3)

      if (!showTimezones) return

      let isWanted = true  // the file can arrive after the layer has been switched off again
      
      // Load and render timezone boundaries
      fetch('/timezones.geojson')
        .then(res => res.json())
        .then(data => {
          if (!isWanted || !sceneRef.current) return
          timezoneDataRef.current = data

          const timezoneGroup = new THREE.Group()
          timezoneGroup.name = 'timezone-boundaries'
          
          // Process each feature (timezone boundary)
          data.features.forEach((feature, featureIndex) => {
            if (feature.geometry.type === 'Polygon') {
              feature.geometry.coordinates.forEach(ring => {
                const points = ring.map(coord =>
                  latLonToVector3(coord[1], coord[0], 2.005)
                )

                const lineGeometry = new THREE.BufferGeometry().setFromPoints(points)
                const lineMaterial = new THREE.LineBasicMaterial({
                  color: isBWMode ? 0x0f0f0f : 0xffffff,  // Check current BW mode state
                  transparent: true,
                  opacity: 0,
                  depthWrite: false  // zones share their borders: a dimmed line must not hide parts of the bright one in the same place
                })

                const line = new THREE.Line(lineGeometry, lineMaterial)
                line.userData.featureIndex = featureIndex
                timezoneGroup.add(line)
              })
            } else if (feature.geometry.type === 'MultiPolygon') {
              feature.geometry.coordinates.forEach(polygon => {
                polygon.forEach(ring => {
                  const points = ring.map(coord =>
                    latLonToVector3(coord[1], coord[0], 2.005)
                  )

                  const lineGeometry = new THREE.BufferGeometry().setFromPoints(points)
                  const lineMaterial = new THREE.LineBasicMaterial({
                    color: isBWMode ? 0x0f0f0f : 0xffffff,  // Check current BW mode state
                    transparent: true,
                    opacity: 0,
                    depthWrite: false
                  })

                  const line = new THREE.Line(lineGeometry, lineMaterial)
                  line.userData.featureIndex = featureIndex
                  timezoneGroup.add(line)
                })
              })
            }
          })

          // International Date Line
          const dateLinePoints = []
          for (let lat = -90; lat <= 90; lat += 1) {
            const phi = (90 - lat) * (Math.PI / 180)
            const theta = (180 + 180) * (Math.PI / 180)
            const radius = 2.006
            
            dateLinePoints.push(new THREE.Vector3(
              -radius * Math.sin(phi) * Math.cos(theta),
              radius * Math.cos(phi),
              radius * Math.sin(phi) * Math.sin(theta)
            ))
          }

          const dateLineGeometry = new THREE.BufferGeometry().setFromPoints(dateLinePoints)
          const dateLineMaterial = new THREE.LineBasicMaterial({
            color: 0xffffff, 
            transparent: true,
            opacity: 0.8,
            depthWrite: false
          })

          const dateLine = new THREE.Line(dateLineGeometry, dateLineMaterial)
          dateLine.userData.isDateLine = true
          timezoneGroup.add(dateLine)

          // Create label as a curved mesh that follows the sphere
          const canvas = document.createElement('canvas')
          const context = canvas.getContext('2d')
          canvas.width = 512
          canvas.height = 128

          context.fillStyle = isBWMode ? 'rgba(0, 0, 0, 0.9)' : 'rgba(255, 255, 255, 0.9)'
          context.font = '42px system-ui'
          context.textAlign = 'center'
          context.textBaseline = 'middle'
          context.fillText('International Date Line', canvas.width / 2, canvas.height / 2)

          const texture = new THREE.CanvasTexture(canvas)

          // Use a curved plane geometry that follows the sphere
          const labelGeometry = new THREE.PlaneGeometry(0.4, 0.085, 32, 1)

          // Curve the geometry to match Earth's surface
          const positions = labelGeometry.attributes.position
          for (let i = 0; i < positions.count; i++) {
            const x = positions.getX(i)
            
            // Bend along the x-axis to follow meridian curvature
            const bendRadius = 2.008
            const angle = x / bendRadius
            
            positions.setX(i, bendRadius * Math.sin(angle))
            positions.setZ(i, -bendRadius * (1 - Math.cos(angle)))
          }
          positions.needsUpdate = true
          labelGeometry.computeVertexNormals()

          const labelMaterial = new THREE.MeshBasicMaterial({ 
            map: texture,
            transparent: true,
            opacity: 0.7,
            side: THREE.DoubleSide,
            depthTest: true
          })

          const labelMesh = new THREE.Mesh(labelGeometry, labelMaterial)

          // Position on sphere at equator, slightly east of 180° longitude
          const labelLat = 0
          const labelLon = 179  // Shifted 1° west of the date line
          const phi = (90 - labelLat) * (Math.PI / 180)
          const theta = (labelLon + 180) * (Math.PI / 180)
          const radius = 2.008  // Closer to surface: was 2.05

          labelMesh.position.set(
            -radius * Math.sin(phi) * Math.cos(theta),
            radius * Math.cos(phi),
            radius * Math.sin(phi) * Math.sin(theta)
          )

          // Orient tangent to sphere surface
          const normal = new THREE.Vector3(
            -Math.sin(phi) * Math.cos(theta),
            Math.cos(phi),
            Math.sin(phi) * Math.sin(theta)
          )
          labelMesh.lookAt(labelMesh.position.clone().add(normal))
          labelMesh.rotateZ(Math.PI / 2) // Make text vertical

          labelMesh.userData.isDateLineLabel = true
          timezoneGroup.add(labelMesh)
          
          sceneRef.current.add(timezoneGroup)
          
          // Fade in
          animateValue(0, 0.3, (v) => {
            timezoneGroup.traverse((child) => {
              if (child.material) {
                if (child.userData.isDateLine || child.isSprite || child.userData.isDateLineLabel) {
                  child.material.opacity = Math.min(child.material.opacity, 0.9)
                } else {
                  child.material.opacity = v
                }
              }
            })
          })
          
        })
        .catch(err => console.error('Error loading timezone boundaries:', err))

      return () => { isWanted = false }
    }, [showTimezones])

    // Effect to show/hide FIR region boundaries
    useEffect(() => {
      if (tooltipRef.current) tooltipRef.current.style.display = 'none'
      if (!sceneRef.current) return

      // Remove existing FIR boundaries if exists
      removeLayer('fir-boundaries', 0.3)

      if (!showFirRegions) return

      let isWanted = true  // the file can arrive after the layer has been switched off again

      fetch('/fir-regions.geojson')
        .then(res => res.json())
        .then(data => {
          if (!isWanted || !sceneRef.current) return
          firDataRef.current = data

          const firGroup = new THREE.Group()
          firGroup.name = 'fir-boundaries'

          // Subdivide a ring so that no segment spans more than maxDeg degrees,
          // interpolating along great-circle arcs to keep lines on the sphere.
          const subdivideRing = (ring, maxDeg = 2) => {
            const out = []
            for (let i = 0; i < ring.length; i++) {
              const [lon1, lat1] = ring[i]
              out.push(ring[i])
              if (i < ring.length - 1) {
                const [lon2, lat2] = ring[i + 1]
                const dLat = Math.abs(lat2 - lat1)
                const dLon = Math.abs(lon2 - lon1)
                const dist = Math.max(dLat, dLon)
                if (dist > maxDeg) {
                  const steps = Math.ceil(dist / maxDeg)
                  for (let s = 1; s < steps; s++) {
                    const t = s / steps
                    out.push([lon1 + (lon2 - lon1) * t, lat1 + (lat2 - lat1) * t])
                  }
                }
              }
            }
            return out
          }

          // Build map of FIR_NAMEs that have twin features on both sides of the date line
          // Store the overlapping lat range so we only suppress the shared seam portion
          const dateLineSplitLatRange = {}  // name -> { east: [minLat, maxLat], west: [minLat, maxLat] }
          data.features.forEach(f => {
            const name = f.properties.FIR_NAME
            if (!name) return
            for (const poly of f.geometry.coordinates) {
              const ring = poly[0]
              // Find points near the date line and their lat range
              const dlPoints = ring.filter(c => Math.abs(Math.abs(c[0]) - 180) < 1)
              if (dlPoints.length === 0) continue
              const dlLats = dlPoints.map(c => c[1])
              const minLat = Math.min(...dlLats)
              const maxLat = Math.max(...dlLats)
              const lons = ring.map(c => c[0])
              const side = lons.some(l => l > 170) && !lons.some(l => l < -170) ? 'east'
                         : lons.some(l => l < -170) && !lons.some(l => l > 170) ? 'west' : null
              if (!side) continue
              if (!dateLineSplitLatRange[name]) dateLineSplitLatRange[name] = {}
              dateLineSplitLatRange[name][side] = [minLat, maxLat]
            }
          })
          // Compute the overlapping lat range for each split name
          const dateLineOverlap = {}  // name -> [minLat, maxLat] of overlap
          for (const [name, sides] of Object.entries(dateLineSplitLatRange)) {
            if (sides.east && sides.west) {
              const overlapMin = Math.max(sides.east[0], sides.west[0])
              const overlapMax = Math.min(sides.east[1], sides.west[1])
              if (overlapMin < overlapMax) {
                // Expand by a small margin to cover tiny coordinate mismatches between twins
                dateLineOverlap[name] = [overlapMin - 1, overlapMax + 1]
              }
            }
          }

          const buildRingLine = (ring, featureIndex, firKey, overlapRange) => {
            const subdividedRing = subdivideRing(ring)

            // Split into segments, breaking where both endpoints are on the date line
            // Only suppress within the overlapping lat range of twin features
            const isDateLineLon = (lon) => Math.abs(Math.abs(lon) - 180) < 0.5
            const isInOverlap = (lat) => overlapRange && lat >= overlapRange[0] && lat <= overlapRange[1]

            const segments = []
            let currentSegment = []

            for (let i = 0; i < subdividedRing.length; i++) {
              const coord = subdividedRing[i]
              const prevCoord = i > 0 ? subdividedRing[i - 1] : null

              if (prevCoord && isDateLineLon(coord[0]) && isDateLineLon(prevCoord[0]) && isInOverlap(coord[1]) && isInOverlap(prevCoord[1])) {
                if (currentSegment.length >= 2) {
                  segments.push(currentSegment)
                }
                currentSegment = [coord]
              } else {
                currentSegment.push(coord)
              }
            }
            if (currentSegment.length >= 2) {
              segments.push(currentSegment)
            }

            for (const segment of segments) {
              const points = segment.map(coord =>
                latLonToVector3(coord[1], coord[0], 2.005)
              )
              const lineGeometry = new THREE.BufferGeometry().setFromPoints(points)
              const lineMaterial = new THREE.LineBasicMaterial({
                color: isBWModeRef.current ? 0x0f0f0f : 0xffffff,
                transparent: true,
                opacity: 0,
                depthTest: true,
                depthWrite: false
              })
              const line = new THREE.Line(lineGeometry, lineMaterial)
              line.userData.featureIndex = featureIndex
              line.userData.firKey = firKey
              firGroup.add(line)
            }
          }

          data.features.forEach((feature, featureIndex) => {
            const firKey = `${feature.properties.ICAO_CODE}:${feature.properties.FIR_NAME}`
            const overlapRange = dateLineOverlap[feature.properties.FIR_NAME] || null
            if (feature.geometry.type === 'Polygon') {
              feature.geometry.coordinates.forEach(ring => buildRingLine(ring, featureIndex, firKey, overlapRange))
            } else if (feature.geometry.type === 'MultiPolygon') {
              feature.geometry.coordinates.forEach(polygon => {
                polygon.forEach(ring => buildRingLine(ring, featureIndex, firKey, overlapRange))
              })
            }
          })

          sceneRef.current.add(firGroup)

          // Fade in
          animateValue(0, 0.3, (v) => {
            firGroup.traverse((child) => {
              if (child.material) {
                child.material.opacity = v
              }
            })
          })

        })
        .catch(err => console.error('Error loading FIR boundaries:', err))

      return () => { isWanted = false }
    }, [showFirRegions])

    // Tooltip: show FIR name on hover when FIR boundaries are visible
    useEffect(() => {
      const canvas = canvasRef.current
      if (!canvas || isMobile) return

      const resetHighlight = () => {
        highlightedFirRef.current = null
        const firGroup = sceneRef.current?.getObjectByName('fir-boundaries')
        if (firGroup) {
          firGroup.traverse((child) => {
            if (child.material && child.userData.featureIndex !== undefined) {
              child.material.opacity = 0.3
              child.material.color.setHex(isBWMode ? 0x0f0f0f : 0xffffff)
            }
          })
        }
      }

      const handleMouseMove = (e) => {
        if (!showFirRegions || !tooltipRef.current || !cameraRef.current || !sceneRef.current || searchedRef.current?.closeness > 0) {
          if (tooltipRef.current) tooltipRef.current.style.display = 'none'
          return
        }

        const rect = canvas.getBoundingClientRect()
        mouseRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
        mouseRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1

        raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current)

        const earthMesh = sceneRef.current.getObjectByName('earth-sphere')
        if (!earthMesh) {
          tooltipRef.current.style.display = 'none'
          return
        }

        const intersects = raycasterRef.current.intersectObject(earthMesh)

        if (intersects.length > 0) {
          const point = intersects[0].point
          const { lat, lon } = vector3ToLatLon(point)

          // Throttle point-in-polygon search to when mouse moves > 3px
          const dx = e.clientX - (lastMousePos.current?.x || 0)
          const dy = e.clientY - (lastMousePos.current?.y || 0)
          if (dx * dx + dy * dy >= 9) {
            lastMousePos.current = { x: e.clientX, y: e.clientY }

            let matchedFeatureIndex = null
            const firData = firDataRef.current
            if (firData) {
              for (let i = 0; i < firData.features.length; i++) {
                const feature = firData.features[i]
                const geom = feature.geometry
                let polygons = []

                if (geom.type === 'Polygon') {
                  polygons = [geom.coordinates]
                } else if (geom.type === 'MultiPolygon') {
                  polygons = geom.coordinates
                }

                for (const polygon of polygons) {
                  if (pointInPolygon([lon, lat], polygon)) {
                    matchedFeatureIndex = i
                    break
                  }
                }
                if (matchedFeatureIndex !== null) break
              }

              // If point-in-polygon missed (edge/gap), keep previous match
              if (matchedFeatureIndex === null) {
                matchedFeatureIndex = highlightedFirRef.current
              }
            }

            if (matchedFeatureIndex !== null) {
              const feature = firData.features[matchedFeatureIndex]
              const rawName = feature.properties.FIR_NAME
              const firName = rawName ? rawName.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : null
              const icaoCode = feature.properties.ICAO_CODE

              if (firName) {
                tooltipRef.current.textContent = `${firName} · ${icaoCode}`
              } else {
                tooltipRef.current.textContent = 'Unknown FIR'
              }
              tooltipRef.current.style.display = 'block'

              if (matchedFeatureIndex !== highlightedFirRef.current) {
                highlightedFirRef.current = matchedFeatureIndex
                const matchedFirKey = `${icaoCode}:${rawName}`
                const firGroup = sceneRef.current.getObjectByName('fir-boundaries')
                if (firGroup) {
                  firGroup.traverse((child) => {
                    if (child.material && child.userData.featureIndex !== undefined) {
                      if (child.userData.firKey === matchedFirKey) {
                        child.material.opacity = 1.0
                        child.material.color.setHex(isBWMode ? 0x000000 : 0xffffff)
                      } else {
                        child.material.opacity = 0.1
                        child.material.color.setHex(isBWMode ? 0x0f0f0f : 0xffffff)
                      }
                    }
                  })
                }
              }
            }
          }

          // Keep tooltip position updated while over the Earth
          tooltipRef.current.style.left = `${e.clientX + 16}px`
          tooltipRef.current.style.top = `${e.clientY + 16}px`
        } else {
          tooltipRef.current.style.display = 'none'
          resetHighlight()
        }
      }

      const handleMouseLeave = () => {
        if (tooltipRef.current) tooltipRef.current.style.display = 'none'
        resetHighlight()
      }

      canvas.addEventListener('mousemove', handleMouseMove)
      canvas.addEventListener('mouseleave', handleMouseLeave)

      return () => {
        canvas.removeEventListener('mousemove', handleMouseMove)
        canvas.removeEventListener('mouseleave', handleMouseLeave)
      }
    }, [showFirRegions, isMobile, isBWMode])

    // Tooltip: show IANA timezone on hover when timezone boundaries are visible
    useEffect(() => {
      const canvas = canvasRef.current
      if (!canvas || isMobile) return

      const resetHighlight = () => {
        highlightedTimezoneRef.current = null
        const tzGroup = sceneRef.current?.getObjectByName('timezone-boundaries')
        if (tzGroup) {
          tzGroup.traverse((child) => {
            if (child.material && child.userData.featureIndex !== undefined) {
              child.material.opacity = 0.3
              child.material.color.setHex(isBWMode ? 0x0f0f0f : 0xffffff)
            }
          })
        }
      }

      const handleMouseMove = (e) => {
        if (!showTimezones || !tooltipRef.current || !cameraRef.current || !sceneRef.current || searchedRef.current?.closeness > 0) {
          if (tooltipRef.current && !showFirRegions) tooltipRef.current.style.display = 'none'
          if (highlightedTimezoneRef.current !== null) resetHighlight()
          return
        }

        const rect = canvas.getBoundingClientRect()
        mouseRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
        mouseRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1

        raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current)

        const earthMesh = sceneRef.current.getObjectByName('earth-sphere')
        if (!earthMesh) {
          tooltipRef.current.style.display = 'none'
          return
        }

        const intersects = raycasterRef.current.intersectObject(earthMesh)

        if (intersects.length > 0) {
          const point = intersects[0].point
          const { lat, lon } = vector3ToLatLon(point)

          try {
            const tz = tzlookup(lat, lon)
            // Offsets depend on the date (DST), so use the flight's when there is one
            const flight = searchedRef.current?.flight ? flightDataRef.current : null
            const offsetDate = flight
              ? new Date(flight.departureTime.getTime() + animationProgressRef.current * flight.flightDurationMs)
              : new Date()
            const formatter = new Intl.DateTimeFormat('en-US', {
              timeZone: tz,
              timeZoneName: 'shortOffset'
            })
            const parts = formatter.formatToParts(offsetDate)
            const offsetPart = parts.find(p => p.type === 'timeZoneName')
            const offset = offsetPart ? offsetPart.value : ''

            tooltipRef.current.textContent = `${tz} · ${offset}`
            tooltipRef.current.style.display = 'block'
            tooltipRef.current.style.left = `${e.clientX + 16}px`
            tooltipRef.current.style.top = `${e.clientY + 16}px`

            // Throttle point-in-polygon search to when mouse moves > 3px
            const dx = e.clientX - (lastMousePos.current?.x || 0)
            const dy = e.clientY - (lastMousePos.current?.y || 0)
            if (dx * dx + dy * dy >= 9) {
              lastMousePos.current = { x: e.clientX, y: e.clientY }

              // Find which GeoJSON feature contains this point
              let matchedFeatureIndex = null
              const tzData = timezoneDataRef.current
              if (tzData) {
                for (let i = 0; i < tzData.features.length; i++) {
                  const feature = tzData.features[i]
                  const geom = feature.geometry
                  let polygons = []

                  if (geom.type === 'Polygon') {
                    polygons = [geom.coordinates]
                  } else if (geom.type === 'MultiPolygon') {
                    polygons = geom.coordinates
                  }

                  for (const polygon of polygons) {
                    if (pointInPolygon([lon, lat], polygon)) {
                      matchedFeatureIndex = i
                      break
                    }
                  }
                  if (matchedFeatureIndex !== null) break
                }
              }

              if (matchedFeatureIndex !== null && matchedFeatureIndex !== highlightedTimezoneRef.current) {
                highlightedTimezoneRef.current = matchedFeatureIndex
                const tzGroup = sceneRef.current.getObjectByName('timezone-boundaries')
                if (tzGroup) {
                  tzGroup.traverse((child) => {
                    if (child.material && child.userData.featureIndex !== undefined) {
                      if (child.userData.featureIndex === matchedFeatureIndex) {
                        child.material.opacity = 1.0
                        child.material.color.setHex(isBWMode ? 0x000000 : 0xffffff)
                      } else {
                        child.material.opacity = 0.1
                        child.material.color.setHex(isBWMode ? 0x0f0f0f : 0xffffff)
                      }
                    }
                  })
                }
              } else if (matchedFeatureIndex === null && highlightedTimezoneRef.current !== null) {
                resetHighlight()
              }
            }
          } catch {
            tooltipRef.current.style.display = 'none'
            resetHighlight()
          }
        } else {
          tooltipRef.current.style.display = 'none'
          resetHighlight()
        }
      }

      const handleMouseLeave = () => {
        if (tooltipRef.current && !showFirRegions) tooltipRef.current.style.display = 'none'
        resetHighlight()
      }

      canvas.addEventListener('mousemove', handleMouseMove)
      canvas.addEventListener('mouseleave', handleMouseLeave)

      return () => {
        canvas.removeEventListener('mousemove', handleMouseMove)
        canvas.removeEventListener('mouseleave', handleMouseLeave)
      }
    }, [showTimezones, showFirRegions, isMobile, isBWMode])

    useEffect(() => {
      if (!twilightLinesRef.current.terminatorDay) return
      
      const duration = 300 // milliseconds
      const startTime = Date.now()
      
      // Store starting opacities
      const startOpacities = {
        terminator: twilightLinesRef.current.terminatorDay.material.opacity,
        civil: twilightLinesRef.current.civilDay.material.opacity,
        nautical: twilightLinesRef.current.nauticalDay.material.opacity,
        astronomical: twilightLinesRef.current.astronomicalDay.material.opacity
      }
      
      // Target opacities based on toggle state
      const targetOpacities = showTwilightLines ? {
        terminator: 0.8,
        civil: 0.6,
        nautical: 0.4,
        astronomical: 0.3
      } : {
        terminator: 0,
        civil: 0,
        nautical: 0,
        astronomical: 0
      }
      
      const animate = () => {
        const elapsed = Date.now() - startTime
        const t = Math.min(elapsed / duration, 1)
        const easeT = t * (2 - t) // Ease out
        
        // Interpolate opacities
        const currentOpacities = {
          terminator: startOpacities.terminator + (targetOpacities.terminator - startOpacities.terminator) * easeT,
          civil: startOpacities.civil + (targetOpacities.civil - startOpacities.civil) * easeT,
          nautical: startOpacities.nautical + (targetOpacities.nautical - startOpacities.nautical) * easeT,
          astronomical: startOpacities.astronomical + (targetOpacities.astronomical - startOpacities.astronomical) * easeT
        }
        
        // Update all line materials
        twilightLinesRef.current.terminatorDay.material.opacity = currentOpacities.terminator
        twilightLinesRef.current.terminatorNight.material.opacity = currentOpacities.terminator
        twilightLinesRef.current.civilDay.material.opacity = currentOpacities.civil
        twilightLinesRef.current.civilNight.material.opacity = currentOpacities.civil
        twilightLinesRef.current.nauticalDay.material.opacity = currentOpacities.nautical
        twilightLinesRef.current.nauticalNight.material.opacity = currentOpacities.nautical
        twilightLinesRef.current.astronomicalDay.material.opacity = currentOpacities.astronomical
        twilightLinesRef.current.astronomicalNight.material.opacity = currentOpacities.astronomical
        
        if (t < 1) {
          requestAnimationFrame(animate)
        } else {
          // At end of fade-out, hide the lines
          if (!showTwilightLines) {
            twilightLinesRef.current.terminatorDay.visible = false
            twilightLinesRef.current.terminatorNight.visible = false
            twilightLinesRef.current.civilDay.visible = false
            twilightLinesRef.current.civilNight.visible = false
            twilightLinesRef.current.nauticalDay.visible = false
            twilightLinesRef.current.nauticalNight.visible = false
            twilightLinesRef.current.astronomicalDay.visible = false
            twilightLinesRef.current.astronomicalNight.visible = false
          }
        }
      }
      
      // At start of fade-in, show the lines
      if (showTwilightLines) {
        twilightLinesRef.current.terminatorDay.visible = true
        twilightLinesRef.current.terminatorNight.visible = true
        twilightLinesRef.current.civilDay.visible = true
        twilightLinesRef.current.civilNight.visible = false // Night side twilight hidden
        twilightLinesRef.current.nauticalDay.visible = true
        twilightLinesRef.current.nauticalNight.visible = false
        twilightLinesRef.current.astronomicalDay.visible = true
        twilightLinesRef.current.astronomicalNight.visible = false
      }
      
      animate()
      
    }, [showTwilightLines])

    // Aurora activity for the flight, or for now when there is none, and the strokes that point to the aurora along the path
    useEffect(() => {
      const flight = flightResults ? flightDataRef.current : null
      let isCurrent = true
      let easing = null

      const load = async () => {
        const start = flight ? flight.departureTime.getTime() : Date.now()
        const path = flight && pathOf(flight.route, AURORA_SAMPLES)
        const activity = isOpening ? typicalAurora(openingDeparture ?? Date.now()) : await loadAuroraActivity(start, start + (flight?.flightDurationMs ?? 0))
        const samples = path && await seeAuroraAlong(path, activity.series).catch(() => null)
        if (!isCurrent || !sceneRef.current) return
        if (flight) searchedRef.current?.setAurora(samples)
        if (flight) alongPathRef.current = { ...alongPathRef.current, aurora: samples }
        const shown = auroraActivityRef.current = { previous: auroraActivityRef.current.current, current: activity, mix: 0 }
        easing = animateValue(0, 1, value => { shown.mix = value })
        setAuroraNote({ flightResults, isOpening, label: activity.label })
      }

      load()
      const timer = setInterval(load, AURORA_REFRESH_MS)
      return () => {
        isCurrent = false
        clearInterval(timer)
        easing?.cancel()
        auroraActivityRef.current.mix = 1
      }
    }, [flightResults, isOpening, openingDeparture])

    // Aurora layer: the oval and the strokes along the path. Not drawn at all while it is off
    useEffect(() => {
      const start = auroraShownRef.current
      const easing = animateValue(start, showAurora ? 1 : 0, value => {
        auroraShownRef.current = value
        setOval({ opacity: 1 })
      })
      return () => easing.cancel()
    }, [showAurora])

    // Sea ice layer. Glaciers stay
    useEffect(() => {
      const easing = animateValue(seaIceShownRef.current, showSeaIce ? 1 : 0, value => {
        seaIceShownRef.current = value
        iceRef.current?.setSeaIce(value)
      })
      return () => easing.cancel()
    }, [showSeaIce])

    // Moon layer: the line along the path, and the moon itself. Not the moon stat
    useEffect(() => {
      const easing = animateValue(moonShownRef.current, showMoonPath ? 1 : 0, value => { moonShownRef.current = value })
      return () => easing.cancel()
    }, [showMoonPath])

    useEffect(() => {
      if (twilightLinesRef.current.terminatorDay) {
        // In BW mode: dark gray for all
        // In color mode: different blues for each twilight type
        
        if (isBWMode) {
          const color = 0x202020  // Dark gray
          
          twilightLinesRef.current.terminatorDay.material.color.setHex(color)
          twilightLinesRef.current.terminatorNight.material.color.setHex(color)
          twilightLinesRef.current.civilDay.material.color.setHex(color)
          twilightLinesRef.current.civilNight.material.color.setHex(color)
          twilightLinesRef.current.nauticalDay.material.color.setHex(color)
          twilightLinesRef.current.nauticalNight.material.color.setHex(color)
          twilightLinesRef.current.astronomicalDay.material.color.setHex(color)
          twilightLinesRef.current.astronomicalNight.material.color.setHex(color)
        } else {
          // Color mode: different shades of blue
          twilightLinesRef.current.terminatorDay.material.color.setHex(0xd8e8f8)  // Pale blue
          twilightLinesRef.current.terminatorNight.material.color.setHex(0xd8e8f8)
          twilightLinesRef.current.civilDay.material.color.setHex(0x6ba3d8)  // Light blue
          twilightLinesRef.current.civilNight.material.color.setHex(0x6ba3d8)
          twilightLinesRef.current.nauticalDay.material.color.setHex(0x4a7fb8)  // Medium blue
          twilightLinesRef.current.nauticalNight.material.color.setHex(0x4a7fb8)
          twilightLinesRef.current.astronomicalDay.material.color.setHex(0x3d6fa0)  // Dark blue
          twilightLinesRef.current.astronomicalNight.material.color.setHex(0x3d6fa0)
        }
      }
    }, [isBWMode])

    // The panel follows a little behind the plane; line them up when playback stops
    useEffect(() => {
      if (!isPlaying) setAnimationProgress(animationProgressRef.current)
    }, [isPlaying])

    const handleProgressChange = (newProgress) => {
      setAnimationProgress(newProgress)
      animationProgressRef.current = newProgress
    }

    // Play and Pause, for the button and the space bar alike. After the landing it is from the start again
    const togglePlayback = () => {
      if (animationProgressRef.current >= 1) handleProgressChange(0)
      if (!isPlayingRef.current) foldPanel(true)
      setIsPlaying(!isPlayingRef.current)
    }

    // Keyboard controls for animation
    useEffect(() => {
      const handleKeyPress = (e) => {

          // Ignore keyboard shortcuts when typing in input fields
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
          return
        }

        // Leave browser shortcuts (Cmd+F, Ctrl+L, ...) alone
        if (e.metaKey || e.ctrlKey || e.altKey) return
        
        // The space bar flips a switch, or presses a button of a panel, reached with the Tab key
        if (e.code === 'Space' && e.target.matches?.('[role="switch"], .side-fold :focus-visible, .flight-input-wrapper :focus-visible, .playback-panel button:focus-visible')) return

        // Only respond to spacebar when there's a flight
        if (e.code === 'Space' && searchedRef.current?.flight) {
          e.preventDefault()
          togglePlayback()
        }

        // A for airports toggle
        if (e.key === 'a' || e.key === 'A') {
          setShowAirports(prev => !prev)
        }

        // P for plane toggle
        if (e.key === 'p' || e.key === 'P') {
          setShowPlaneIcon(prev => {
            showPlaneIconRef.current = !prev
            return !prev
          })
        }

        // T, G and F for timezones, graticule and airspace: each takes the place of the others
        if (e.key === 't' || e.key === 'T') {
          toggleGlobeLines('timezones')
        }

        if (e.key === 'g' || e.key === 'G') {
          toggleGlobeLines('graticule')
        }

        if (e.key === 'f' || e.key === 'F') {
          toggleGlobeLines('airspace')
        }

        // N for the aurora (northern lights)
        if (e.key === 'n' || e.key === 'N') {
          setShowAurora(prev => !prev)
        }

        // I for the sea ice
        if (e.key === 'i' || e.key === 'I') {
          setShowSeaIce(prev => !prev)
        }

        // L for twilight lines toggle
        if (e.key === 'l' || e.key === 'L') {
          setShowTwilightLines(prev => !prev)
        }

        // M for moon path toggle
        if (e.key === 'm' || e.key === 'M') {
          setShowMoonPath(prev => !prev)
        }

      }
      
      window.addEventListener('keydown', handleKeyPress)
      
      return () => {
        window.removeEventListener('keydown', handleKeyPress)
      }

    }, [])

    /**
     * Puts a flight on the globe and lets it take off. For all of them: estimated, from the list, by number, and from a link.
     * @param {object} route - from layOut
     * @param {object} departure - airport
     * @param {object} arrival - airport
     * @param {string} [number] - of a real flight
     */
    const showFlight = (route, departure, arrival, number) => {
      const lasts = Math.round(route.lasts / 60_000), { daylight } = route
      const moonData = computeMoonSummary(placesAlong(route, MOON_SAMPLES), route.leaves, route.lasts)
      const eclipse = seeEclipseAlong(route)
      const moonAlong = eclipse ? undefined : moonData?.perPoint      // in an eclipse the moon is in front of the sun, and that is told instead
      alongPathRef.current = { moon: moonAlong, aurora: null, eclipse }

      setFlightResults({ route, number, distance: Math.round(route.km), minutes: lasts, daylight, darkness: lasts - daylight, moonData })
      flightDataRef.current = { departure, arrival, departureTime, flightDurationMs: route.lasts, route }
      setFlightPath({ departure, arrival })
      foldPanel(true)
      setAnimationProgress(0)
      animationProgressRef.current = 0

      const takesOff = !isMotionReduced()
      searchedRef.current.begin(route, {
        moon: moonAlong,
        eclipse,
        viewportScale: viewportScaleRef.current,
        view: viewOfRoute(route, screenSize()),
        isFollowing: takesOff,
      })
      setAutoRotate(false)
      autoRotateRef.current = false

      // Off it goes, unless motion is switched off: then it is seen from above, and waits for Play
      setFollowPlaneMode(takesOff)
      setIsPlaying(takesOff)
    }

    const calculateFlight = () => {
      const departure = airports?.[departureCode], arrival = airports?.[arrivalCode]
      if (!departure || !arrival) return
      showFlight(layOut({ from: { ...departure, code: departureCode }, to: { ...arrival, code: arrivalCode }, departure: departureTime }), departure, arrival)
      navigate(buildRoutePath(departureCode, arrivalCode, departureTime), { replace: true })
    }

    const handleCallsignSearch = async (inputOverride) => {
      const flightId = (inputOverride ?? callsignInput).trim()
      setIsCallsignSearching(true)
      setCallsignError(null)
      try {
        const result = await lookupFlight(flightId)
        if (!result) {
          setCallsignError('Flight not found')
        } else {
          setCallsignSearchResult(result)
          // Set default departure time from typicalDepartureTimeUtc
          if (result.typicalDepartureTimeUtc) {
            const [hh, mm] = result.typicalDepartureTimeUtc.split(':').map(Number)
            const now = new Date()
            now.setUTCHours(hh, mm, 0, 0)
            setDepartureTime(now)
          }
        }
      } catch (err) {
        if (err.message === 'rate_limited') {
          setCallsignError('Flight data is temporarily unavailable. Please try again later.')
        } else if (err.message === 'server_error') {
          setCallsignError('Flight data service is temporarily unavailable. Please try again later.')
        } else {
          setCallsignError('Unable to search flights. Please try again.')
        }
      } finally {
        setIsCallsignSearching(false)
      }
    }

    const handleCallsignStart = () => {
      if (callsignSearchResult) startFlight(callsignSearchResult, callsignInput, setCallsignError)
    }

    // Start a flight picked from the list in the Route panel
    const handleRouteFlightStart = async (flightNumber, route) => {
      setRouteFlightError(null)
      setIsRouteFlightLoading(true)
      try {
        const result = await lookupFlight(flightNumber, route)
        if (result) startFlight(result, flightNumber, setRouteFlightError)
        else setRouteFlightError('No recorded path found for this flight.')
      } catch {
        setRouteFlightError('This flight isn’t available right now. Please try again later.')
      } finally {
        setIsRouteFlightLoading(false)
      }
    }

    // Draw and prepare a real flight. flightNumber goes into the link; problems go to setError.
    const startFlight = ({ summary, path, totalDurationMs }, flightNumber, setError) => {
      try {
        // The path runs from take-off to landing, with offsets counted from take-off

        if (!path?.length) {
          setError('No recorded path found for this flight.')
          return
        }

        // Look up airports by ICAO
        const departureAirportObj = airportsIcao?.[summary.orig_icao] ?? null
        const destIcao = summary.dest_icao_actual ?? summary.dest_icao
        const arrivalAirportObj = airportsIcao?.[destIcao] ?? null

        if (!departureAirportObj || !arrivalAirportObj) {
          setError('Could not resolve airport coordinates for this flight.')
          return
        }

        const from = { ...departureAirportObj, code: departureAirportObj.iata || summary.orig_icao }
        const to = { ...arrivalAirportObj, code: arrivalAirportObj.iata || destIcao }
        setDepartureCode(from.code)
        setArrivalCode(to.code)
        setDepartureAirport(departureAirportObj)
        setArrivalAirport(arrivalAirportObj)

        // Build control points with absolute timestamps derived from
        // user-chosen departureTime + relative offsets
        const baseTime = departureTime.getTime()
        const controlPointsWithTime = path.map(p => ({
          lat: p.lat,
          lon: p.lon,
          timestamp: new Date(baseTime + p.offsetMs).toISOString(),
        }))

        // Fallback: insufficient waypoints — degrade to great circle
        if (controlPointsWithTime.length < 2) {
          showFlight(layOut({ from, to, departure: departureTime }), departureAirportObj, arrivalAirportObj)
          navigate(buildRoutePath(from.code, to.code, departureTime), { replace: true })
          return
        }

        // Add airport endpoints
        const controlPoints = [
          { lat: departureAirportObj.lat, lon: departureAirportObj.lon, timestamp: new Date(baseTime).toISOString() },
          ...controlPointsWithTime,
          { lat: arrivalAirportObj.lat, lon: arrivalAirportObj.lon, timestamp: new Date(baseTime + totalDurationMs).toISOString() },
        ]

        // Filter out control points that are nearly in the same place, so the curve
        // doesn't kink. Points closer than this to their predecessor are removed.
        const MIN_CP_DISTANCE_KM = 10
        const filteredControlPoints = [controlPoints[0]]
        for (let i = 1; i < controlPoints.length; i++) {
          const prev = filteredControlPoints[filteredControlPoints.length - 1]
          const curr = controlPoints[i]
          const dLat = (curr.lat - prev.lat) * Math.PI / 180
          const dLon = (curr.lon - prev.lon) * Math.PI / 180
          const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(prev.lat * Math.PI / 180) * Math.cos(curr.lat * Math.PI / 180) *
            Math.sin(dLon / 2) ** 2
          const distKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
          if (i === controlPoints.length - 1) {
            // Arrival airport: always kept, in place of a last track point beside it
            if (distKm < MIN_CP_DISTANCE_KM && filteredControlPoints.length > 1) filteredControlPoints.pop()
            filteredControlPoints.push(curr)
          } else if (distKm >= MIN_CP_DISTANCE_KM) {
            filteredControlPoints.push(curr)
          }
        }

        const route = layOut({ from, to, departure: departureTime, lasts: totalDurationMs, path: createFlownPath(filteredControlPoints, ROUTE_CURVE_TENSION) })
        showFlight(route, departureAirportObj, arrivalAirportObj, (summary.flight || flightNumber).replace(/\s+/g, ''))

        const dt = DateTime.fromJSDate(departureTime, { zone: 'utc' })
        navigate(`/flight/${flightNumber.trim()}/${dt.toFormat('yyyy-MM-dd')}/${dt.toFormat('HHmm')}`, { replace: true })
      } catch {
        setError('Unable to load flight route. Please try again.')
      }
    }

    const handleScrubbing = (isScrubbing) => { isScrubbingRef.current = isScrubbing }

    const searchAirports = (query) => airportIndex ? searchAirportIndex(airportIndex, query) : []

    // EK205 -> Emirates
    const getAirlineName = (flightNumber) => airlines?.find(({ iata }) => iata === flightNumber.slice(0, 2))?.name ?? ''

    const searchAirlines = (query) => {
      if (!airlines || query.length < 2) return []

      const upperQuery = query.toUpperCase()
      const exactIataMatches = []
      const iataStartMatches = []
      const exactIcaoMatches = []
      const icaoStartMatches = []
      const nameMatches = []
      const aliasMatches = []

      for (const airline of airlines) {
        const iata = (airline.iata ?? '').toUpperCase()
        const name = (airline.name ?? '').toUpperCase()
        const icao = (airline.icao ?? '').toUpperCase()
        const alias = (airline.alias ?? '').toUpperCase()

        if (iata === upperQuery) {
          exactIataMatches.push(airline)
        } else if (iata.startsWith(upperQuery)) {
          iataStartMatches.push(airline)
        } else if (icao === upperQuery) {
          exactIcaoMatches.push(airline)
        } else if (icao.startsWith(upperQuery)) {
          icaoStartMatches.push(airline)
        } else if (name.includes(upperQuery)) {
          nameMatches.push(airline)
        } else if (alias && alias.includes(upperQuery)) {
          aliasMatches.push(airline)
        }
      }

      return [...exactIataMatches, ...iataStartMatches, ...exactIcaoMatches, ...icaoStartMatches, ...nameMatches, ...aliasMatches].slice(0, 8)
    }

    // Update scene background when B&W mode changes
    useEffect(() => {
      // Sync isBWMode state to ref and update colors
      isBWModeRef.current = isBWMode
      
      // Update Safari status bar and html background
      document.documentElement.style.background = isBWMode ? BG_COLOR_BW : BG_COLOR_DARK
      const meta = document.getElementById('theme-color-meta')
      if (meta) meta.setAttribute('content', isBWMode ? BG_COLOR_BW : BG_COLOR_DARK)
      
      if (!sceneRef.current) return
      
      // Target values for each mode
      const targets = isBWMode ? {
        bgColor: new THREE.Color(BG_COLOR_BW),
        ambientIntensity: 1.8,
        overlayIntensity: 0.55,
        graticuleColor: 0x0f0f0f
      } : {
        bgColor: new THREE.Color(BG_COLOR_DARK),
        ambientIntensity: 0.3,
        overlayIntensity: 0.65,
        graticuleColor: 0xffffff
      }
      
      // Capture starting values
      const startBg = skyColorRef.current.clone()
      const startAmbient = ambientLightRef.current?.intensity || 0.3
      const startOverlay = twilightSphereRef.current?.material.uniforms.overlayIntensity.value || 0.65
      
      // Track if textures have been swapped (at midpoint)
      let texturesSwapped = false
      
      // Animate the transition
      const duration = 400 // milliseconds
      const startTime = Date.now()
      
      const animateTransition = () => {
        const elapsed = Date.now() - startTime
        const t = Math.min(elapsed / duration, 1)
        const easeT = t * (2 - t) // Ease out
        
        // Interpolate background color
        skyColorRef.current.lerpColors(startBg, targets.bgColor, easeT)
        
        // Interpolate ambient light
        if (ambientLightRef.current) {
          ambientLightRef.current.intensity = startAmbient + (targets.ambientIntensity - startAmbient) * easeT
        }
        
        // Interpolate overlay intensity
        if (twilightSphereRef.current) {
          twilightSphereRef.current.material.uniforms.overlayIntensity.value = 
            startOverlay + (targets.overlayIntensity - startOverlay) * easeT
        }
        
        // Interpolate bump scale
        const earthSphere = sceneRef.current.getObjectByName('earth-sphere')
        if (earthSphere) {
          const bumpTarget = targetBumpScaleRef.current
          const startBump = isBWMode ? bumpTarget : 0
          const endBump = isBWMode ? 0 : bumpTarget
          earthSphere.material.bumpScale = startBump + (endBump - startBump) * easeT
        }

        // The glow of the air, only in color mode
        if (airRef.current) {
          airRef.current.material.uniforms.uOpacity.value = isBWMode ? 1 - easeT : easeT
          airRef.current.visible = !isBWMode || t < 1
        }

        // The ice is white in color mode, and only an outline in Paper Mode
        iceRef.current?.setPaper(isBWMode ? easeT : 1 - easeT)
        eclipseLayerRef.current?.setPaper(isBWMode ? easeT : 1 - easeT)

        // Interpolate graticule color
        const graticule = sceneRef.current.getObjectByName('graticule')
        if (graticule) {
          const startGraticuleColor = isBWMode ? new THREE.Color(0xffffff) : new THREE.Color(0x0f0f0f)
          const endGraticuleColor = new THREE.Color(targets.graticuleColor)
          const currentColor = new THREE.Color().lerpColors(startGraticuleColor, endGraticuleColor, easeT)
          
          graticule.traverse((child) => {
            if (child.material) {
              child.material.color.copy(currentColor)
            }
          })
        }

        // Interpolate timezone color
        const timezones = sceneRef.current.getObjectByName('timezone-boundaries')
        if (timezones) {
          const startTimezoneColor = isBWMode ? new THREE.Color(0xffffff) : new THREE.Color(0x0f0f0f)
          const endTimezoneColor = new THREE.Color(targets.graticuleColor)
          const currentColor = new THREE.Color().lerpColors(startTimezoneColor, endTimezoneColor, easeT)
          
          timezones.traverse((child) => {
            if (child.material) {
              child.material.color.copy(currentColor)
            }
          })
        }
        
        // Interpolate FIR boundaries color
        const firBoundaries = sceneRef.current.getObjectByName('fir-boundaries')
        if (firBoundaries) {
          const startFirColor = isBWMode ? new THREE.Color(0xffffff) : new THREE.Color(0x0f0f0f)
          const endFirColor = new THREE.Color(targets.graticuleColor)
          const currentFirColor = new THREE.Color().lerpColors(startFirColor, endFirColor, easeT)

          firBoundaries.traverse((child) => {
            if (child.material) {
              child.material.color.copy(currentFirColor)
            }
          })
        }

        setLabelsPaper(isBWMode ? easeT : 1 - easeT)
        majorAirportsRef.current?.setPaper(isBWMode ? easeT : 1 - easeT)

        setOval({ opacity: t < 0.5 ? 1 - t * 2 : t * 2 - 1 })      // out, and in again in its other colours
        
        // Swap textures at midpoint
        if (t >= 0.5 && !texturesSwapped) {
          texturesSwapped = true
          auroraOvalRef.current?.setPaper(isBWMode)
          openingRef.current?.setPaper(isBWMode)
          searchedRef.current?.setPaper(isBWMode)
          
          // Toggle ocean mask for BW mode
          if (oceanShaderUniformsRef.current && oceanShaderUniformsRef.current.oceanMask) {
            oceanShaderUniformsRef.current.oceanMask.value = isBWMode ? new THREE.Texture() : oceanMaskTextureRef.current
          }

        }
        
        if (t < 1) {
          requestAnimationFrame(animateTransition)
        }
      }
      
      animateTransition()
      
    }, [isBWMode])

    const layerGroups = [
      { name: 'Sky', layers: [
        { id: 'aurora', name: 'Aurora', letter: 'N', isOn: showAurora, onToggle: () => setShowAurora(!showAurora) },
        { id: 'moon', name: 'Moon', letter: 'M', isOn: showMoonPath, onToggle: () => setShowMoonPath(!showMoonPath), isDisabled: !flightResults && !isOpening },
        { id: 'twilight', name: 'Twilight', letter: 'L', isOn: showTwilightLines, onToggle: () => setShowTwilightLines(!showTwilightLines) },
      ] },
      { name: 'Globe', layers: [
        { id: 'sea-ice', name: 'Sea Ice', letter: 'I', isOn: showSeaIce, onToggle: () => setShowSeaIce(!showSeaIce) },
        { id: 'airports', name: 'Airports', letter: 'A', isOn: showAirports, onToggle: () => setShowAirports(!showAirports) },
      ] },
      { name: 'Lines', isOneAtATime: true, layers: [
        { id: 'graticule', name: 'Graticule', letter: 'G', isOn: showGraticule, onToggle: () => toggleGlobeLines('graticule') },
        { id: 'timezones', name: 'Timezones', letter: 'T', isOn: showTimezones, onToggle: () => toggleGlobeLines('timezones') },
        { id: 'airspace', name: 'Airspace', letter: 'F', isOn: showFirRegions, onToggle: () => toggleGlobeLines('airspace') },
      ] },
    ]

    // Not layers but ways of seeing: Follow Plane on or off, and Paper Mode off or on
    const viewChoices = [
      { name: 'View', options: ['Plane', 'Globe'], chosen: followPlaneMode ? 'Plane' : 'Globe', onChoose: (option) => setFollowPlaneMode(option === 'Plane'), isDisabled: !flightResults },
      { name: 'Mode', options: ['Screen', 'Paper'], chosen: isBWMode ? 'Paper' : 'Screen', onChoose: (option) => setIsBWMode(option === 'Paper') },
    ]

    // Where the aurora's strength comes from. None while it is worked out for another flight, or when the layer is off
    const isNoteCurrent = showAurora && auroraNote?.flightResults === flightResults && auroraNote.isOpening === isOpening
    const auroraSource = isNoteCurrent ? `On ${flightResults || isOpening ? 'this flight' : 'the globe'}: ${auroraNote.label}` : null
    const menu = { page: menuPage, onPage: setMenuPage, texts: menuTexts, choices: viewChoices, groups: layerGroups, auroraNote: auroraSource }

    // At the bottom left, and in the menu on phones
    const credits = (
      <>
        <img src={isBWMode ? '/github-icon-bw.svg' : '/github-icon.svg'} alt="GitHub" className="github-icon" />
        <a href="https://github.com/StudioFolder/lightpath" target="_blank" rel="noopener noreferrer">{packageJson.version}</a>
        <span className="apart">Made by</span>
        <a href="https://studiofolder.it" target="_blank" rel="noopener noreferrer">Studio Folder</a>
        <a href="mailto:lightpath@studiofolder.it" className="apart">Contact</a>
      </>
    )

    return (
      <div className={`app ${isLoading ? 'loading' : 'loaded'} ${isBWMode ? 'bw-mode' : ''} ${isPlaying ? 'playing' : ''} ${showMobileMenu ? 'menu-open' : ''} ${isMobileMenuClosing ? 'menu-closing' : ''}`}>
        <div className="info-overlay">
          <img 
            src={isBWMode ? "/lightpath-logo-black.png" : "/lightpath-logo-white.png"}
            alt="Lightpath"
            className="logo"
            onClick={resetToHome}
          />
        </div>

        {/* Hamburger menu button - shows on mobile */}
        {isMobile && (
          <button 
            className={`hamburger-button ${isHamburgerOpen ? 'open' : ''}`}
            onClick={() => {
              if (isMobileMenuAnimating) return
              if (!showMobileMenu) {
                setIsMobileMenuAnimating(true)
                setShowMobileMenu(true)
                setIsHamburgerOpen(true)
                setIsPanelCollapsed(true)  // ← add this
                setTimeout(() => setIsMobileMenuAnimating(false), 50)
              } else {
                setIsMobileMenuAnimating(true)
                setIsHamburgerOpen(false)
                setIsMobileMenuClosing(true)
                setTimeout(() => {      // once it has faded out
                  setShowMobileMenu(false)
                  setMenuPage(null)
                  setIsMobileMenuClosing(false)
                  setIsMobileMenuAnimating(false)
                }, 250)
              }
            }}
            aria-label="Menu"
          >
            <span className="hamburger-line"></span>
            <span className="hamburger-line"></span>
          </button>
        )}

        {/* Mobile menu: a glass panel over the globe, and the footer */}
        {showMobileMenu && (
          <div className={`mobile-menu-offcanvas ${isMobileMenuClosing ? 'closing' : ''}`}>
            <div className="mobile-menu-content-wrap">
              <SideMenu {...menu} isInMenu />
            </div>
            <div className="mobile-menu-bottom">
              <div className="mobile-menu-footer">
                {credits}
                <ShareLink {...shared} label="Share" />
              </div>
            </div>
          </div>
        )}

        <SideMenu {...menu} />

        <div className="footer-info">
          {credits}
        </div>
        <div className="footer-info footer-share">
          <ShareLink {...shared} label={hasRoute ? 'Share this flight' : 'Share'} className={flightPath && animationProgress >= 1 ? 'landed' : ''} />
        </div>

        <FlightInputPanel
          key={panelKey}
          departureCode={departureCode}
          arrivalCode={arrivalCode}
          departureAirport={departureAirport}
          arrivalAirport={arrivalAirport}
          departureTime={departureTime}
          airports={airports}
          airportsIcao={airportsIcao}
          isPanelCollapsed={isPanelCollapsed}
          isPanelFading={isPanelFading}
          isBWMode={isBWMode}
          isMobile={isMobile}
          showMobileMenu={showMobileMenu}
          searchMode={searchMode}
          setSearchMode={setSearchMode}
          callsignInput={callsignInput}
          setCallsignInput={setCallsignInput}
          callsignSearchResult={callsignSearchResult}
          setCallsignSearchResult={setCallsignSearchResult}
          callsignError={callsignError}
          setCallsignError={setCallsignError}
          isCallsignSearching={isCallsignSearching}
          setDepartureCode={setDepartureCode}
          setDepartureAirport={setDepartureAirport}
          setArrivalCode={setArrivalCode}
          setArrivalAirport={setArrivalAirport}
          setSearchEditing={setSearchEditing}
          setDepartureTime={setDepartureTime}
          foldPanel={foldPanel}
          setIsHamburgerOpen={setIsHamburgerOpen}
          setMenuPage={setMenuPage}
          setShowMobileMenu={setShowMobileMenu}
          searchAirlines={searchAirlines}
          searchAirports={searchAirports}
          calculateFlight={calculateFlight}
          handleCallsignSearch={handleCallsignSearch}
          handleCallsignStart={handleCallsignStart}
          handleRouteFlightStart={handleRouteFlightStart}
          isRouteFlightLoading={isRouteFlightLoading}
          routeFlightError={routeFlightError}
          setRouteFlightError={setRouteFlightError}
          getAirlineName={getAirlineName}
        />

        <ShareButton
          rendererRef={rendererRef}
          sceneRef={sceneRef}
          flightResults={flightResults}
          isPanelCollapsed={isPanelCollapsed}
          isBWMode={isBWMode}
          isPlaying={isPlaying}
          isMobile={isMobile}
        />

        <canvas ref={canvasRef} />   

        {/* What the opening flight is; the animation loop fills in its two lines */}
        <button ref={openingNoteRef} type="button" className={`opening-note ${isOpening ? 'visible' : ''}`} disabled={!isOpening} title="Search this flight" data-umami-event="Search opening flight" onClick={searchOpeningFlight}>
          <span></span>
          <span></span>
        </button>
    
        <PlaybackPanel
          flight={flightResults}
          progress={animationProgress}
          isPlaying={isPlaying}
          isSearchOpen={!isPanelCollapsed}
          isPathExplored={isPathExplored}
          isBWMode={isBWMode}
          onProgressChange={handleProgressChange}
          onHold={handleScrubbing}
          onTogglePlayback={togglePlayback}
        />

        <div ref={tooltipRef} className="globe-tooltip" />

        <div ref={pathHintRef} className="path-hint">{isMobile ? 'Slide along the path to explore it' : 'Move along the path to explore it'}</div>
        <PathTip ref={pathTipRef} reading={pathReading} isPaper={isBWMode} />
      </div>
    )
}

export default App