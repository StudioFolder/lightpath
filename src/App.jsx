import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import './App.css'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import tzlookup from 'tz-lookup'
import pointInPolygon from 'point-in-polygon-hao'
import { DateTime } from 'luxon'
import packageJson from '../package.json'
import ReactMarkdown from 'react-markdown'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { useNavigate, useParams } from 'react-router-dom'
import { latLonToVector3, getFlightScale, getViewportScale, estimateFlightHours } from './utils/geoUtils'
import { lightColour, paperColour, skyDarkness } from './utils/lightColours'
import { indexAirports, searchAirports as searchAirportIndex } from './utils/airportSearch'
import { getSubsolarPoint, getSunAngle, isPointInDaylight, computeMoonSummary } from './utils/solarUtils'
import { createAirportLabel, createAirportLabelTexture, createTransitionLabelTexture, labelSides } from './utils/sceneUtils'
import { animateValue, animateOver } from './utils/animationUtils'
import { createSceneWatcher } from './utils/sceneWatcher'
import { medianKp, seeAlong } from './utils/auroraUtils'
import { createAuroraOval } from './utils/auroraOval'
import { createAuroraWings } from './utils/auroraWings'
import { createAir } from './utils/air'
import { addRelief } from './utils/relief'
import { createMoon } from './utils/moon'
import { createIce } from './utils/ice'
import { createOpeningFlight } from './utils/openingFlight'
import { createRoutePreview } from './utils/routePreview'
import { createCameraView } from './utils/cameraView'
import { createSkyClock } from './utils/skyClock'
import { lookupFlight } from './services/fr24'
import { loadAuroraTables, loadAuroraActivity, typicalAurora, kpAt } from './services/aurora'
import { interpolateTimestamp, createTimeToPath, samplePath, RouteCurve } from './utils/routeInterpolation'
import { buildRoutePath, parseUrlDeparture } from './utils/flightUrl'
import FlightInputPanel from './components/FlightInputPanel'
import LayersPanel, { LayerList } from './components/LayersPanel'
import ShareButton from './components/ShareButton'
import AnimationControls from './components/AnimationControls'
import { Analytics } from '@vercel/analytics/react'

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
const PHONE_MIN_FRAME_MS = 10     // caps 120 Hz phones at 60 frames a second, lets 60 and 90 Hz ones through
const DOT_PULSE_MS = 30           // how often the location dot changes brightness
const AURORA_REFRESH_MS = 15 * 60 * 1000  // how often to ask for newer aurora activity
const AURORA_SAMPLES = 480          // points along the path where the chance of an aurora is worked out
const PANEL_UPDATE_MS = 30        // how often the slider and times follow the plane during playback
const OPENING_WAIT_MS = 5000      // the opening flight waits this long at most for the rest of the globe to load
const MAX_PLAYBACK_STEP_MS = 250  // after a pause (hidden tab, slow device), carry on instead of jumping ahead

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
  const [isPlaying, setIsPlaying] = useState(false)
  const [animationProgress, setAnimationProgress] = useState(0)
  const [showFlightStats, setShowFlightStats] = useState(true)
  
  // Flight Search Mode
  const [searchMode, setSearchMode] = useState('route')  // 'route' | 'callsign'
  const [callsignInput, setCallsignInput] = useState('')
  const [callsignSearchResult, setCallsignSearchResult] = useState(null)
  const [callsignError, setCallsignError] = useState(null)
  const [isCallsignSearching, setIsCallsignSearching] = useState(false)
  const [playedFlight, setPlayedFlight] = useState(null)  // number of the real flight on the globe, null for an estimated route
  const [isOpening, setIsOpening] = useState(!params.segment1 && !params.callsign)  // the opening flight plays until something is searched
  const [openingDeparture, setOpeningDeparture] = useState(null)  // of the opening flight on show (ms)
  const [isRouteFlightLoading, setIsRouteFlightLoading] = useState(false)
  const [routeFlightError, setRouteFlightError] = useState(null)

  // UI State
  const [showAirports, setShowAirports] = useState(true)
  const [showGraticule, setShowGraticule] = useState(true)
  const [, setShowPlaneIcon] = useState(true)
  const [showTimezones, setShowTimezones] = useState(false)
  const [showFirRegions, setShowFirRegions] = useState(false)
  const [showMoonPath, setShowMoonPath] = useState(true)
  const [showAurora, setShowAurora] = useState(true)
  const [showSeaIce, setShowSeaIce] = useState(true)
  const [isLayersOpen, setIsLayersOpen] = useState(false)
  const [auroraNote, setAuroraNote] = useState(null)  // says where the aurora's strength comes from
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false)
  const [panelKey, setPanelKey] = useState(0)  // a new key empties the search panel
  const [isPanelFading, setIsPanelFading] = useState(false) // Drives .fading class for mobile collapse/expand fade-then-switch pattern
  const [autoRotate, setAutoRotate] = useState(true)
  const [isBWMode, setIsBWMode] = useState(false)
  const [followPlaneMode, setFollowPlaneMode] = useState(true)
  const [showTwilightLines, setShowTwilightLines] = useState(false) 
  
  // Accordion/Info State
  const [expandedSection, setExpandedSection] = useState(null)
  const [aboutContent, setAboutContent] = useState('')
  const [dataContent, setDataContent] = useState('')
  const [isClosing, setIsClosing] = useState(false)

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
  const flightLineRef = useRef(null)
  const progressTubeRef = useRef(null)
  const moonVisibilityPathRef = useRef(null)
  const auroraOvalRef = useRef(null)
  const auroraWingsRef = useRef(null)
  const auroraShownRef = useRef(1)  // the layer's own opacity, 0 when it is switched off
  const auroraActivityRef = useRef({ previous: null, current: null, mix: 1 })  // see loadAuroraActivity; mix eases from one to the other
  const transitionLabelsRef = useRef([])
  const departureLabelRef = useRef(null)
  const arrivalLabelRef = useRef(null)
  const planeIconRef = useRef(null)
  const navLightsRef = useRef({ port: null, starboard: null })
  const twilightSphereRef = useRef(null)
  const airRef = useRef(null)    // the glow around the globe
  const iceRef = useRef(null)    // sea ice and glaciers, see ice.js
  const seaIceShownRef = useRef(1)  // 0 when the layer is switched off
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
  const planeTextureRef = useRef(null)
  const planeBWTextureRef = useRef(null)
  
  // Animation & Flight Data
  const flightDataRef = useRef(null)
  const animationProgressRef = useRef(0)
  const hasFlightPathRef = useRef(false)
  const callsignControlPointsRef = useRef(null)
  const callsignArcLengthFractionsRef = useRef(null)
  
  // Feature Toggles (synced with state)
  const autoRotateRef = useRef(true)
  const showPlaneIconRef = useRef(true)
  const showMoonPathRef = useRef(true)
  const isBWModeRef = useRef(false)
  const followPlaneModeRef = useRef(false)
  const isPlayingRef = useRef(false)
  const playbackMsRef = useRef(null)  // how long the whole flight takes to play, null when paused

  // Scaling
  const viewportScaleRef = useRef(getViewportScale(window.innerWidth))
  const targetBumpScaleRef = useRef(7)
  
  // External Data & Intervals
  const timezoneDataRef = useRef(null)
  const firDataRef = useRef(null)
  const highlightedFirRef = useRef(null)

  // Before a flight is played
  const openingRef = useRef(null)          // see openingFlight.js
  const openingWaitsForRef = useRef(new Set(['globe', 'relief', 'aurora', 'names']))  // slow to load or prepare: once the flight moves, nothing should hold it up
  const openingNoteRef = useRef(null)
  const routePreviewRef = useRef(null)     // see routePreview.js
  const previewTimeRef = useRef(null)      // take-off of the route being looked at (ms)
  const cameraMoveRef = useRef(null)       // the camera move under way, with cancel()
  const panelBottomRef = useRef(0)  // how far down the search panel reaches; the opening flights stay clear of it
  const auroraFadeRef = useRef({ opacity: 0, share: 1 })

  // Every fade of the aurora goes through here, so none can bring it back while its layer is off
  const setAuroraOpacity = (opacity = auroraFadeRef.current.opacity) => {
    auroraFadeRef.current.opacity = opacity
    const shown = auroraShownRef.current
    for (const part of [auroraOvalRef.current, auroraWingsRef.current]) {
      if (!part) continue
      part.setOpacity(opacity * shown * auroraFadeRef.current.share)
      part.mesh.visible = shown > 0
    }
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
      const [from, to] = segment.split('-')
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
          setCallsignError('Flight not found in the last 14 days')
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

      if (isMobileDevice || (isTouchDevice && isSmallScreen)) {
        setFollowPlaneMode(true)
      }
    }
    
    checkMobile()
    window.addEventListener('resize', checkMobile)
    
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  // City names in other languages, for the airport search. They wait for the globe, so the
  // first view doesn't get slower; until then cities are found by the names they are shown with.
  useEffect(() => {
    if (isLoading) return
    openingWaitsForRef.current.delete('globe')
    fetch('/city-names.json')
      .then(res => res.json())
      .then(setCityNames)
      .catch(err => {
        console.error('Error loading city names:', err)
        openingWaitsForRef.current.delete('names')
      })
  }, [isLoading])

  const airportIndex = useMemo(() => airports && indexAirports(airports, cityNames ?? undefined), [airports, cityNames])
  useEffect(() => {
    if (cityNames) openingWaitsForRef.current.delete('names')
  }, [cityNames])

  // Load about content on mount (for mobile menu)
  useEffect(() => {
    fetch('/content/about.md')
      .then(res => res.text())
      .then(text => setAboutContent(text))
      .catch(err => console.error('Error loading about content:', err))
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
        }
      })
      setAirports(airportMap)

      const airportIcaoMap = {}
      data.forEach(a => {
        if (a.icao) {
          airportIcaoMap[a.icao] = {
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
      75,  // field of view
      window.innerWidth / window.innerHeight,  // aspect ratio
      0.01,  // near clipping plane
      1000  // far clipping plane
    )
    camera.position.z = 3.5  // move camera back so we can see the sphere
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
    controls.rotateSpeed = 0.4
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

    // The three Earth maps are greyscale, so they are stored on the GPU as one channel
    // (RedFormat) instead of four: same image, a quarter of the memory. Reading one in
    // a shader gives (value, 0, 0), hence the .r and .rrr below.
    const asGreyscale = (texture) => {
      texture.format = THREE.RedFormat
      return texture
    }

    // Load simplified Earth texture
    const earthTexture = asGreyscale(new THREE.TextureLoader().load(
      '/earth-texture.webp',
      () => {
        earthTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
        checkAllLoaded()
      },
      undefined,
      (error) => console.error('Error loading texture:', error)
    ))

    const oceanMaskTexture = asGreyscale(new THREE.TextureLoader().load('/ocean-mask.webp', () => {
      oceanMaskTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    }))
    oceanMaskTextureRef.current = oceanMaskTexture      // now: the switch of Paper Mode may need it before it has loaded

    const bumpTexture = asGreyscale(new THREE.TextureLoader().load(isMobile ? '/earth-bump-mobile.jpg' : '/earth-bump.jpg', () => {
      bumpTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
      renderer.initTexture(bumpTexture)
      openingWaitsForRef.current.delete('relief')
    }))

    const ice = createIce({ oceanMask: oceanMaskTexture, anisotropy: renderer.capabilities.getMaxAnisotropy(), pixelRatio: renderer.getPixelRatio() })
    iceRef.current = ice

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

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `diffuseColor.rgb *= texture2D(map, vMapUv).rrr;
float oceanFactor = texture2D(oceanMask, vMapUv).r;
float elevation = texture2D(elevationMap, vMapUv).r;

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
    planeTextureRef.current = planeTexture
    planeBWTextureRef.current = planeBWTexture

    // Create a plane mesh instead of sprite
    const planeSize = window.innerWidth <= 600 ? 0.06 : 0.04
    const planeGeometry = new THREE.PlaneGeometry(planeSize, planeSize)
    planeGeometry.rotateX(Math.PI / 2)  // Rotate geometry 90° around X axis
    planeGeometry.rotateY(Math.PI)
    const planeMaterial = new THREE.MeshBasicMaterial({
      map: planeTexture,
      transparent: true,
      side: THREE.DoubleSide
    })
    const planeMesh = new THREE.Mesh(planeGeometry, planeMaterial)
    planeMesh.visible = false

    scene.add(planeMesh)
    planeIconRef.current = planeMesh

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

    const navLightSize = planeSize * 0.55
    const createNavLight = (color) => {
      const mat = new THREE.SpriteMaterial({
        map: navGlowTexture,
        color: color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const sprite = new THREE.Sprite(mat)
      sprite.scale.set(navLightSize, navLightSize, 1)
      sprite.visible = false
      scene.add(sprite)
      return sprite
    }
    navLightsRef.current.port = createNavLight(0xffffff)
    navLightsRef.current.starboard = createNavLight(0xffffff)

    // The glow of the air, and in Paper Mode a soft edge
    const air = createAir()
    scene.add(air)
    airRef.current = air

    // The moon, for the opening flights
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

    // Add a marker at user location
    const dotGeometry = new THREE.SphereGeometry(0.01, 32, 32)
    const dotMaterial = new THREE.MeshStandardMaterial({ 
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 1,
      roughness: 0.8,
      metalness: 0.1
    })
    const dot = new THREE.Mesh(dotGeometry, dotMaterial)

    // Function to position dot based on lat/lon
    function positionDotAtLocation(lat, lon) {
      dot.position.copy(latLonToVector3(lat, lon, 2))
    }

    // Function to point camera at a location
    function centerCameraOnLocation(lat, lon) {
      camera.position.copy(latLonToVector3(lat, lon, 5))
      camera.lookAt(0, 0, 0)
      controls.update()
    }

    // Try to get user's location
    dot.visible = false
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const userLat = position.coords.latitude
          const userLon = position.coords.longitude
          positionDotAtLocation(userLat, userLon)
          dot.visible = true
          centerCameraOnLocation(userLat, userLon)
        },
        (_error) => {
          centerCameraOnLocation(45.464, 9.190)
        }
      )
    } else {
      centerCameraOnLocation(45.464, 9.190)
    }

    sphere.add(dot)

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
        animateValue(0, 1, value => setAuroraOpacity(value))
        openingWaitsForRef.current.delete('aurora')
      })
      .catch(err => {
        console.error('Error loading aurora data:', err)
        openingWaitsForRef.current.delete('aurora')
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

    // Lights the globe for the moment on show. seasonTime sets the time of year of the aurora and of the sea ice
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

      const share = sky.aurora * (1 - 0.45 * opening.closeness)  // from close by the aurora would fill the picture
      if (auroraFadeRef.current.share !== share) {
        auroraFadeRef.current.share = share
        setAuroraOpacity()
      }
      updateAurora(new Date(sky.ms), sunDirection, new Date(sky.season))

      ice.update(sky.season, elapsed)
      material.iceVersion = ice.version  // so that sceneWatcher notices when the ice changes
    }

    // The flight that plays until something is searched
    const cameraView = createCameraView(camera)
    const opening = createOpeningFlight({
      planeTexture,
      planePaperTexture: planeBWTexture,
      glowTexture: navGlowTexture,
      loadTexture: (texture) => renderer.initTexture(texture),
      isStill: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    })
    scene.add(opening.group)
    for (const group of [opening.group, moon.group]) renderer.compile(group, camera, scene)      // now, not when the plane or the moon first appears
    openingRef.current = opening
    if (isOpening) opening.begin()
    const endOpening = () => setIsOpening(false)  // touching the globe hands it over
    renderer.domElement.addEventListener('pointerdown', endOpening)
    let openingSince = null
    let openingDeparture = null
    let panelBottom = null
    let lastNoteUpdate = 0
    let flightNight = 0      // how dark the sky is for the flight that was searched

    // 5. Animation loop
    const sceneWatcher = createSceneWatcher()
    let frameRequest = null
    let lastFrameTime = 0
    let lastDrawTime = -Infinity
    let lastDrawId = null       // the renderer's own count, to notice drawing done elsewhere
    let lastPulseTime = -Infinity
    let lastPanelUpdate = 0
    let needsDraw = true
    const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

    // Scratch objects for animation loop — reused every frame, never allocate inside animate()
    const _tangent = new THREE.Vector3()
    const _normal = new THREE.Vector3()
    const _right = new THREE.Vector3()
    const _up = new THREE.Vector3()
    const _surfaceOffset = new THREE.Vector3()
    const _forwardOffset = new THREE.Vector3()
    const _matrix = new THREE.Matrix4()
    const _planeNormal = new THREE.Vector3()
    const _south = new THREE.Vector3()
    const _east = new THREE.Vector3()
    const _actualSouth = new THREE.Vector3()
    const _tiltedNormal = new THREE.Vector3()
    const _currentNormal = new THREE.Vector3()
    const _targetNormal = new THREE.Vector3()
    const _axis = new THREE.Vector3()
    const _camTarget = new THREE.Vector3()
    const _navLightPos = new THREE.Vector3()
    const _screen = new THREE.Vector2()

    function animate(currentTime) {
      frameRequest = requestAnimationFrame(animate)

      const elapsed = Math.max(0, currentTime - lastFrameTime)
      if (isMobileDevice && elapsed < PHONE_MIN_FRAME_MS) return
      lastFrameTime = currentTime

      // Playback: move by the time that has really passed, so the plane is always where
      // it should be when the screen refreshes, whatever the refresh rate
      const isPlayback = playbackMsRef.current !== null
      if (isPlayback) {
        const step = Math.min(elapsed, MAX_PLAYBACK_STEP_MS) / playbackMsRef.current
        const progress = Math.min(animationProgressRef.current + step, 1)
        animationProgressRef.current = progress

        if (progress >= 1) {
          playbackMsRef.current = null
          setIsPlaying(false)
          setShowFlightStats(true)
        }
        if (progress >= 1 || currentTime - lastPanelUpdate >= PANEL_UPDATE_MS) {
          lastPanelUpdate = currentTime
          setAnimationProgress(progress)
        }
      }

      // Pulsate the dot brightness, unless the dot is on the far side of the globe
      const isDotInView = dot.visible && dot.position.dot(camera.position) > 3.9
      if (isDotInView && currentTime - lastPulseTime >= DOT_PULSE_MS) {
        lastPulseTime = currentTime
        const time = Date.now() * 0.002
        dotMaterial.emissiveIntensity = 0.5 + Math.sin(time) * 0.5
      }

      // Light the globe for the opening flight, the flight being played, the route being looked at, or now
      if (!opening.isEnding) {
        // From one flight to the next the sun takes as long as the globe, and waits for it after a hiccup
        const { departure } = opening
        updateSun(`opening ${departure}`, opening.time, departure, Math.min(elapsed, 50), opening.strength === 1 ? opening.turnMs : 1500)
        if (departure !== openingDeparture) {
          openingDeparture = departure
          setOpeningDeparture(departure)
        }
      } else if (flightDataRef.current && hasFlightPathRef.current) {
        const { departureTime, flightDurationMs } = flightDataRef.current
        const start = departureTime.getTime()
        updateSun(`from ${start}`, start + animationProgressRef.current * flightDurationMs, start + flightDurationMs / 2, elapsed)
      } else if (previewTimeRef.current) {
        updateSun(`from ${previewTimeRef.current}`, previewTimeRef.current, previewTimeRef.current, elapsed)
      } else {
        updateSun('now', Date.now(), Date.now(), elapsed)
      }

      // The opening flight moves only once everything heavy is in place
      if (!opening.isOver) {
        openingSince ??= openingWaitsForRef.current.has('globe') ? null : currentTime
        const isReady = openingSince !== null && (openingWaitsForRef.current.size === 0 || currentTime - openingSince > OPENING_WAIT_MS)
        const { width, height } = renderer.getSize(_screen)
        const bottom = panelBottomRef.current
        panelBottom = panelBottom === null ? bottom : panelBottom + (bottom - panelBottom) * (1 - Math.exp(-elapsed / 350))
        opening.update(elapsed, !isReady, { width, height, panelBottom })
        if (openingNoteRef.current && currentTime - lastNoteUpdate > 100) {
          lastNoteUpdate = currentTime
          const { title, line } = opening.caption
          const [first, second] = openingNoteRef.current.children
          if (first.textContent !== title) first.textContent = title
          if (second.textContent !== line) second.textContent = line
        }
      }
      atmosphereGlow.material.uniforms.share.value = (1 - air.material.uniforms.uOpacity.value) * (1 - opening.strength)
      reliefUniforms.uRelief.value = isBWModeRef.current ? 0 : opening.closeness
      moon.update(opening.time, reliefUniforms.uReliefSun.value, opening.presence, opening.closeness, isBWModeRef.current)
      for (const uniform of [reliefUniforms.uReliefMoon, air.material.uniforms.uMoon]) uniform.value.copy(moon.direction)
      reliefUniforms.uMoonlight.value = air.material.uniforms.uMoonlight.value = moon.light

      // How far along the path the plane is. animationProgressRef is a fraction of
      // the flight's *time*; on flight-mode routes the two differ (see createTimeToPath).
      const pathProgress = flightDataRef.current?.timeToPath
        ? flightDataRef.current.timeToPath(animationProgressRef.current)
        : animationProgressRef.current

      // Update flight path progress visualization
      if (hasFlightPathRef.current && flightLineRef.current && flightLineRef.current.userData.routeCurve) {
        const progress = pathProgress
        const curve = flightLineRef.current.userData.routeCurve

        auroraWingsRef.current?.setProgress(progress)

        // Reveal progress tube via drawRange
        if (progressTubeRef.current && progress > 0) {
          const geo = progressTubeRef.current.geometry
          const totalIndices = geo.index ? geo.index.count : geo.attributes.position.count
          progressTubeRef.current.geometry.setDrawRange(0, Math.floor(progress * totalIndices))
        } else if (progressTubeRef.current) {
          progressTubeRef.current.geometry.setDrawRange(0, 0)
        }

        // Update moon visibility base line and glow tube reveal (synced to main tube progress).
        // Children are tagged 'colour' (line + glow) or 'paper' (stepped band); only the
        // current mode's children are shown.
        if (moonVisibilityPathRef.current) {
          const activeMoonMode = isBWModeRef.current ? 'paper' : 'colour'
          moonVisibilityPathRef.current.children.forEach(child => {
            const { startFraction, endFraction, pointCount, indexCount, mode } = child.userData

            if (mode && mode !== activeMoonMode) {
              child.visible = false
            } else if (progress >= endFraction) {
              child.visible = true
              child.geometry.setDrawRange(0, Infinity)
            } else if (progress <= startFraction) {
              child.visible = false
            } else {
              child.visible = true
              const segmentProgress = (progress - startFraction) / (endFraction - startFraction)
              if (indexCount) {
                child.geometry.setDrawRange(0, Math.floor(segmentProgress * indexCount))
              } else {
                child.geometry.setDrawRange(0, Math.ceil(segmentProgress * pointCount))
              }
            }
          })
        }

        // Update pre-created transition labels and rings visibility
        transitionLabelsRef.current.forEach(label => {
          const transitionT = label.userData.transitionT
          const ring = label.userData.ring

          if (transitionT <= progress) {
            label.visible = true
            const isCallsignMode = flightLineRef.current?.userData.isCallsignMode
            const point = isCallsignMode ? curve.getPointAt(transitionT) : curve.getPoint(transitionT)
            if (isCallsignMode) point.normalize().multiplyScalar(2.01)
            const eScale = flightLineRef.current?.userData.elementScale || 1.0
            const N = point.clone().normalize()
            const radialLift = N.multiplyScalar(0.03 * eScale)
            const B = label.userData.binormalDirection
            const lateralShift = B ? B.clone().multiplyScalar(0.04 * eScale) : new THREE.Vector3()
            label.position.copy(point).add(radialLift).add(lateralShift)

            const fadeProgress = (progress - transitionT) / 0.02
            label.material.opacity = Math.min(fadeProgress, 1)

            if (ring) {
              ring.visible = true
              ring.position.copy(point)
              const tangent = (isCallsignMode ? curve.getTangentAt(transitionT) : curve.getTangent(transitionT)).normalize()
              ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent)
              ring.material.opacity = Math.min(fadeProgress, 1)
            }
          } else {
            label.visible = false
            label.material.opacity = 0
            if (ring) {
              ring.visible = false
              ring.material.opacity = 0
            }
          }
        })
      }

      // Update plane icon position and rotation
      let planeNight = 0
      if (hasFlightPathRef.current && flightLineRef.current && planeIconRef.current) {
        const progress = pathProgress
        const curve = flightLineRef.current.userData.routeCurve
        
        if (curve && progress > 0 && progress < 1) {
          // Get current position
          const isCallsignMode = flightLineRef.current?.userData.isCallsignMode
          const position = isCallsignMode ? curve.getPointAt(progress) : curve.getPoint(progress)
          if (isCallsignMode) position.normalize().multiplyScalar(2.01)

          // Get tangent (direction of travel)
          _tangent.copy(isCallsignMode ? curve.getTangentAt(progress) : curve.getTangent(progress)).normalize()
          
          // Get normal (pointing away from Earth)
          _normal.copy(position).normalize()
          
          // Calculate right vector
          _right.crossVectors(_tangent, _normal).normalize()
          
          // Recalculate up to ensure orthogonal
          _up.crossVectors(_right, _tangent).normalize()
          
          // Position plane slightly above surface and ahead along the path
          const eScale = flightLineRef.current?.userData.elementScale || 1.0
          _surfaceOffset.copy(_normal).multiplyScalar(0.02 * eScale)
          _forwardOffset.copy(_tangent).multiplyScalar(0.035 * eScale)
          planeIconRef.current.position.copy(position).add(_surfaceOffset).add(_forwardOffset)

          // Camera follow mode
          if (followPlaneModeRef.current && isPlayingRef.current) {
            // Disable OrbitControls when following
            controls.enabled = false
            
            // Store original distance when first enabling follow mode
            if (!camera.userData.followModeDistance) {
              camera.userData.followModeDistance = camera.position.length()
            }
            
            // Use stored distance
            const targetDistance = camera.userData.followModeDistance
            
            // Get plane's normal (pointing away from Earth)
            _planeNormal.copy(position).normalize()
            
            // Create a tilt: shift camera 10° toward south, scaled for short flights
            const followScaleFactor = flightLineRef.current?.userData.scaleFactor || 1.0
            const tiltAngle = (10 * followScaleFactor) * Math.PI / 180
            
            // Calculate "south" direction (perpendicular to plane normal, toward negative latitude)
            _south.set(0, -1, 0)
            _east.crossVectors(_planeNormal, _south).normalize()
            _actualSouth.crossVectors(_east, _planeNormal).normalize()
            
            // Tilt the normal slightly toward south
            _tiltedNormal.copy(_planeNormal)
              .multiplyScalar(Math.cos(tiltAngle))
              .add(_actualSouth.multiplyScalar(Math.sin(tiltAngle)))
              .normalize()
            
            // Position camera at tilted angle
            _camTarget.copy(_tiltedNormal).multiplyScalar(targetDistance)
            
            // Smooth camera movement using spherical interpolation (slerp)
            _currentNormal.copy(camera.position).normalize()
            _targetNormal.copy(_camTarget).normalize()
            
            const angle = _currentNormal.angleTo(_targetNormal)
            
            if (angle < 0.0001) {
              // Already at target
              camera.position.copy(_camTarget)
            } else if (angle > Math.PI - 0.0001) {
              // Opposite positions - use linear interpolation
              camera.position.lerp(_camTarget, 0.05)
            } else {
              // Normal case - use spherical interpolation
              const lerpAmount = 0.05
              _axis.crossVectors(_currentNormal, _targetNormal).normalize()
              const quaternion = new THREE.Quaternion().setFromAxisAngle(_axis, angle * lerpAmount)
              _currentNormal.applyQuaternion(quaternion)
              
              // Apply the distance (keeps constant zoom)
              camera.position.copy(_currentNormal.multiplyScalar(targetDistance))
            }
            
            // Point camera at Earth center (0,0,0)
            camera.lookAt(0, 0, 0)
            
            // Update controls target to Earth center
            controls.target.set(0, 0, 0)
          } else {
            // Re-enable OrbitControls when not following or paused
            controls.enabled = true
            
            // Clear stored distance when disabling follow mode
            camera.userData.followModeDistance = null
            
            // Make sure controls target is at Earth center
            controls.target.set(0, 0, 0)
          }
          
          // Set orientation using basis vectors
          _matrix.makeBasis(_right, _up, _tangent.negate())
          planeIconRef.current.quaternion.setFromRotationMatrix(_matrix)
          
          // Fade out near the end
          let opacity = 1
          if (progress > 0.95) {
            opacity = (1 - progress) / 0.05  // Fade out in last 5%
          }
          
          planeIconRef.current.material.opacity = showPlaneIconRef.current ? opacity : 0
          planeIconRef.current.visible = showPlaneIconRef.current && opacity > 0

          // Get lat/lon from the position on the path, for the light there
          const posLen = position.length()
          const lat = Math.asin(position.y / posLen) * 180 / Math.PI
          const lon = Math.atan2(position.z, -position.x) * 180 / Math.PI - 180
          const { departureTime: depTime, flightDurationMs: durMs } = flightDataRef.current ?? {}
          const sunAngle = depTime ? getSunAngle(lat, lon, new Date(depTime.getTime() + animationProgressRef.current * durMs)) : 0
          planeNight = skyDarkness(sunAngle)

          // Nav lights — visible only in color mode during astronomical twilight/darkness
          const portLight = navLightsRef.current.port
          const starLight = navLightsRef.current.starboard
          if (portLight && starLight) {
            const showNav = showPlaneIconRef.current && !isBWModeRef.current && opacity > 0
            if (showNav && flightDataRef.current) {
              // Fade in during astronomical twilight (102-108°), full in darkness (>108°)
              const twilightFactor = Math.max(0, Math.min(1, (sunAngle - 102) / 6))

              if (twilightFactor > 0) {
                // Double flash then pause: two rapid flashes within a ~2s cycle
                const cycleMs = 2000
                const t = (currentTime % cycleMs) / cycleMs  // 0..1 over cycle
                // Flash 1: t 0.00-0.08, Flash 2: t 0.12-0.20, dark rest of cycle
                const flash1 = t < 0.08 ? Math.sin(t / 0.08 * Math.PI) : 0
                const flash2 = (t >= 0.12 && t < 0.20) ? Math.sin((t - 0.12) / 0.08 * Math.PI) : 0
                const navPulse = Math.max(flash1, flash2)
                const navOpacity = twilightFactor * (0.05 + 0.95 * navPulse) * opacity

                // Position on wingtips: half-span = planeSize * scale.x / 2
                const basePlaneSize = window.innerWidth <= 600 ? 0.06 : 0.04
                const wingOffset = basePlaneSize * (planeIconRef.current.scale.x || 1) * 0.5

                // Shift back from plane center to wing line (_tangent is negated at this point, so adding moves backward)
                const backOffset = 0.007 * (flightLineRef.current?.userData.elementScale || 1.0)
                _navLightPos.copy(planeIconRef.current.position).addScaledVector(_tangent, backOffset)
                portLight.position.copy(_navLightPos).addScaledVector(_right, -wingOffset)
                portLight.material.opacity = navOpacity
                portLight.visible = true

                starLight.position.copy(_navLightPos).addScaledVector(_right, wingOffset)
                starLight.material.opacity = navOpacity
                starLight.visible = true
              } else {
                portLight.visible = false
                starLight.visible = false
              }
            } else {
              portLight.visible = false
              starLight.visible = false
            }
          }

        } else {
          planeIconRef.current.visible = false
          if (navLightsRef.current.port) navLightsRef.current.port.visible = false
          if (navLightsRef.current.starboard) navLightsRef.current.starboard.visible = false
          // Re-enable OrbitControls when animation ends or is outside valid range
          if (controls) {
            controls.enabled = true
            camera.userData.followModeDistance = null
            controls.target.set(0, 0, 0)
          }
        }
      }

      // The sky darkens while the plane is in the night (not in Paper Mode). It follows a little
      // behind, so that it never jumps when playback starts or the slider is moved
      flightNight += (planeNight - flightNight) * (1 - Math.exp(-elapsed / 500))
      if (Math.abs(planeNight - flightNight) < 0.002) flightNight = planeNight
      scene.background.copy(skyColorRef.current).lerp(nightColor, Math.max(opening.darkness, flightNight) * air.material.uniforms.uOpacity.value)

      // Keep location dot constant size, accounting for viewport width
      const currentDistance = camera.position.length()
      const baseDistance = 5  // Initial camera distance
      const dotScale = (currentDistance / baseDistance) * viewportScaleRef.current
      dot.scale.setScalar(dotScale)
      
      controls.autoRotate = autoRotateRef.current
      controls.update()

      // Drawing is the expensive part, so skip it when it would give the same picture.
      // The canvas is also redrawn if something else has drawn on it (the share card).
      const isMoving = isPlayback || opening.isMoving
      const shouldDraw = needsDraw || isMoving
        || renderer.info.render.frame !== lastDrawId
        || currentTime - lastDrawTime >= MAX_IDLE_MS
        || sceneWatcher.hasChanged(scene, camera)
      if (!shouldDraw) return

      auroraOvalRef.current?.prepare()
      const { width, height } = renderer.getSize(_screen)
      cameraView.draw(() => renderer.render(scene, camera), width, height, opening)
      needsDraw = false
      lastDrawTime = currentTime
      lastDrawId = renderer.info.render.frame
      if (!isMoving) sceneWatcher.remember(scene, camera)
    }
    
    animate(performance.now())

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
      renderer.domElement.removeEventListener('pointerdown', endOpening)
      opening.dispose()
      moon.dispose()
      ice.dispose()
      iceRef.current = null
      openingRef.current = null
      auroraOvalRef.current?.dispose()
      auroraOvalRef.current = null
      renderer.dispose()
      rendererRef.current = null
    }
  }, [])

    // Take the flight off the globe and forget it
    const clearFlight = () => {
      if (flightLineRef.current && sceneRef.current) {
        sceneRef.current.remove(flightLineRef.current)
        flightLineRef.current.traverse((child) => {
          if (child.geometry) child.geometry.dispose()
          if (child.material) {
            if (child.material.map) child.material.map.dispose()
            child.material.dispose()
          }
        })
        flightLineRef.current = null
        progressTubeRef.current = null
        moonVisibilityPathRef.current = null
      }
      
      // Clear labels
      if (departureLabelRef.current && sceneRef.current) {
        sceneRef.current.remove(departureLabelRef.current)
        departureLabelRef.current = null
      }
      if (arrivalLabelRef.current && sceneRef.current) {
        sceneRef.current.remove(arrivalLabelRef.current)
        arrivalLabelRef.current = null
      }
      
      // Reset flight path state
      setFlightPath(null)
      setFlightResults(null)
      setIsPanelCollapsed(false)
      setShowFlightStats(false)
      hasFlightPathRef.current = false
      for (const plane of [planeIconRef.current, navLightsRef.current.port, navLightsRef.current.starboard]) {
        if (plane) plane.visible = false  // the animation loop only looks after them while there is a flight
      }
      transitionLabelsRef.current = []
      
      // Reset animation
      setAnimationProgress(0)
      animationProgressRef.current = 0
      setIsPlaying(false)

      moveOutToHome()
    }

    // Short flights are seen from closer by: back to where the whole globe is in view
    const moveOutToHome = () => {
      const camera = cameraRef.current
      const controls = controlsRef.current
      if (!camera || !controls) return
      cameraMoveRef.current?.cancel()
      const distance = camera.position.length()
      controls.minDistance = Math.min(3.0, distance)
      controls.maxDistance = Math.max(HOME_DISTANCE, distance)
      targetBumpScaleRef.current = bumpFromRadius(HOME_DISTANCE)
      cameraMoveRef.current = animateValue(distance, HOME_DISTANCE, (value) => {
        camera.position.setLength(value)
        if (!isBWModeRef.current && earthMaterialRef.current) earthMaterialRef.current.bumpScale = bumpFromRadius(value)
      }, () => {
        controls.minDistance = 3.0
        controls.maxDistance = HOME_DISTANCE
      })
    }

    // Clear the flight when departure or arrival is being edited
    useEffect(() => {
      if (flightPath || flightResults) clearFlight()
    }, [searchEditing])

    // The logo: back to how the site opens, with an empty panel and the whole globe turning.
    // Layers and Paper Mode stay as they are.
    const resetToHome = () => {
      navigate('/')
      clearFlight()
      setPlayedFlight(null)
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

    // The opening flight: from loading, or from a click on the logo, until something is searched
    const isSearching = !!(departureAirport || arrivalAirport || callsignSearchResult || flightPath)
    const isReadingGlobe = showTimezones || showFirRegions  // pointing at a zone needs the usual view
    if (isOpening && (isSearching || isReadingGlobe)) setIsOpening(false)

    useEffect(() => {
      const opening = openingRef.current
      if (!opening) return
      if (isOpening) {
        if (opening.isEnding) opening.begin(1800)
        return
      }
      if (opening.isEnding) return
      // Hand over above the city just chosen, or else where the flight is, so the globe moves out and doesn't spin round
      if (opening.strength > 0.9 && cameraRef.current) {
        const city = departureAirport ?? arrivalAirport
        cameraRef.current.position.copy(city ? latLonToVector3(city.lat - 10, city.lon, 1) : opening.pose.position).setLength(HOME_DISTANCE)
        cameraRef.current.lookAt(0, 0, 0)
      }
      opening.end()
    }, [isOpening])

    // The estimated route goes on the globe as soon as both airports are in: it costs nothing.
    // Real flights, and the light along the way, wait for Start.
    const canPreview = searchMode === 'route' && !!departureAirport && !!arrivalAirport && departureCode !== arrivalCode
      && !flightPath && !pendingUrlFlight && !pendingCallsignStart
    useEffect(() => {
      if (!canPreview || !sceneRef.current) return

      const preview = createRoutePreview({
        departure: departureAirport, arrival: arrivalAirport, departureCode, arrivalCode,
        isBW: isBWModeRef.current, isMobile, viewportScale: viewportScaleRef.current,
      })
      sceneRef.current.add(preview.group)
      routePreviewRef.current = preview
      centerCameraOnFlight(departureAirport, arrivalAirport, preview.distance)
      setAutoRotate(false)

      const drawing = animateOver(1300, value => preview.draw(value))
      return () => {
        drawing.cancel()
        routePreviewRef.current = null
        animateValue(1, 0, value => preview.setOpacity(value), () => preview.dispose())
      }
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

    useEffect(() => {
      routePreviewRef.current?.setPaper(isBWMode)
      openingRef.current?.setPaper(isBWMode)
    }, [isBWMode])

    useEffect(() => {
      previewTimeRef.current = canPreview ? departureTime.getTime() : null
    }, [canPreview, departureTime])

    useEffect(() => {
      const wrapper = document.querySelector('.flight-input-wrapper')
      const measure = () => {
        const parts = [...wrapper.children].filter(part => !part.matches('.flight-action-row:not(.visible)'))
        panelBottomRef.current = Math.max(...parts.map(part => part.getBoundingClientRect().bottom))
      }
      const observer = new ResizeObserver(measure)
      observer.observe(wrapper)
      window.addEventListener('resize', measure)
      measure()
      return () => {
        observer.disconnect()
        window.removeEventListener('resize', measure)
      }
    }, [panelKey])

    // Effect to draw flight path when flightPath state changes
    useEffect(() => {
      if (!flightPath || !sceneRef.current) return

      // Remove previous flight path if exists
      if (flightLineRef.current) {
        sceneRef.current.remove(flightLineRef.current)
        
        // Dispose all geometries and materials in the group
        flightLineRef.current.traverse((child) => {
          if (child.geometry) child.geometry.dispose()
          if (child.material) {
            if (child.material.map) child.material.map.dispose()
            child.material.dispose()
          }
        })
        
        flightLineRef.current = null
        progressTubeRef.current = null
        moonVisibilityPathRef.current = null
        hasFlightPathRef.current = false
        transitionLabelsRef.current = []
      }

      const { departure, arrival } = flightPath

      // Create a group to hold everything
      const flightGroup = new THREE.Group()

      // Calculate route path: CatmullRom from FR24 control points (callsign mode)
      // or great circle SLERP (route mode)
      const numPoints = 100
      const radius = 2.01
      const callsignCPs = callsignControlPointsRef.current

      const points = []
      let angle = 0  // used only in SLERP segmentData below

      // callsignSourceCurve: the CatmullRom built directly from FR24 control points.
      // Used for arc-length parameterization (getPointAt) and arcLengthFractions.
      let callsignSourceCurve = null

      if (callsignCPs) {
        const cpVecs = callsignCPs.map(cp => latLonToVector3(cp.lat, cp.lon, radius))
        callsignSourceCurve = new RouteCurve(cpVecs, ROUTE_CURVE_TENSION)
        for (let i = 0; i <= numPoints; i++) {
          const pt = callsignSourceCurve.getPointAt(i / numPoints)
          pt.normalize().multiplyScalar(radius)
          points.push(pt)
        }
      } else {
        // Get start and end points as 3D vectors
        const start = latLonToVector3(departure.lat, departure.lon, 1)
        const end = latLonToVector3(arrival.lat, arrival.lon, 1)

        // Calculate angle between vectors
        angle = start.angleTo(end)

        for (let i = 0; i <= numPoints; i++) {
          const fraction = i / numPoints
          const point = new THREE.Vector3()
          if (angle === 0) {
            point.copy(start)
          } else {
            const sinAngle = Math.sin(angle)
            const a = Math.sin((1 - fraction) * angle) / sinAngle
            const b = Math.sin(fraction * angle) / sinAngle
            point.x = a * start.x + b * end.x
            point.y = a * start.y + b * end.y
            point.z = a * start.z + b * end.z
          }
          point.normalize().multiplyScalar(radius)
          points.push(point)
        }
      }

      // Compute arc-length fractions for callsign mode (used for time interpolation)
      let arcLengthFractions = null
      if (callsignSourceCurve) {
        const lengths = callsignSourceCurve.getLengths(callsignCPs.length - 1)
        const total = lengths[lengths.length - 1]
        arcLengthFractions = lengths.map(l => l / total)
        callsignArcLengthFractionsRef.current = arcLengthFractions
      }

      // Calculate day/night segments along the route with sun angle
      if (!flightResults || !departureTime) {
        console.error('Missing flight data for color coding')
        return
      }

      const segmentData = []
      const lat1 = departure.lat * Math.PI / 180
      const lon1 = departure.lon * Math.PI / 180
      const lat2 = arrival.lat * Math.PI / 180
      const lon2 = arrival.lon * Math.PI / 180

      const flightDurationMs = flightDataRef.current?.flightDurationMs ?? ((flightResults.durationHours * 60 + flightResults.durationMins) * 60 * 1000)

      for (let i = 0; i < numPoints; i++) {
        const fraction = (i + 0.5) / numPoints

        // Calculate lat/lon at this point
        let lat, lon
        if (callsignCPs) {
          const pt = callsignSourceCurve.getPointAt(fraction)
          pt.normalize().multiplyScalar(radius)
          lat = Math.asin(pt.y / radius) * 180 / Math.PI
          lon = Math.atan2(pt.z, -pt.x) * 180 / Math.PI - 180
        } else {
          const a = Math.sin((1 - fraction) * angle) / Math.sin(angle)
          const b = Math.sin(fraction * angle) / Math.sin(angle)
          const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2)
          const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2)
          const z = a * Math.sin(lat1) + b * Math.sin(lat2)
          lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI
          lon = Math.atan2(y, x) * 180 / Math.PI
        }

        // Calculate time at this point
        const timeAtPoint = callsignCPs
          ? interpolateTimestamp(callsignCPs, fraction, arcLengthFractions)
          : new Date(departureTime.getTime() + fraction * flightDurationMs)

        // Get sun angle (degrees from subsolar point)
        const sunAngle = getSunAngle(lat, lon, timeAtPoint)
        const inDaylight = sunAngle < 90

        segmentData.push({
          index: i,
          inDaylight,
          sunAngle  // Store the angle for gradient calculations
        })
      }

      // Pre-calculate colors for entire path - BOTH color and B&W versions
        const preCalculatedColorsColor = []
        const preCalculatedColorsBW = []
        const preCalculatedTransitions = []
        let lastWasDaylight = segmentData[0].sunAngle < 95

        for (let i = 0; i < segmentData.length; i++) {
          const segmentInfo = segmentData[i]
          const sunAngle = segmentInfo.sunAngle
          
          // Detect sunset vs sunrise
          let isSunset = false
          if (i > 0) {
            const earlierAngle = segmentData[Math.max(0, i - 1)].sunAngle
            isSunset = sunAngle > earlierAngle
          }
          
          preCalculatedColorsColor.push(lightColour(sunAngle, isSunset))
          preCalculatedColorsBW.push(paperColour(sunAngle))
          
          // Detect daylight/darkness transitions (civil twilight boundary at ~96°)
          const isDaylight = sunAngle < 96  // 90° + 6° (civil twilight)

          if (i > 0 && isDaylight !== lastWasDaylight) {
            const t = i / segmentData.length
            let hours, minutes
            if (callsignCPs) {
              const depMs = new Date(callsignCPs[0].timestamp).getTime()
              const elapsedMs = interpolateTimestamp(callsignCPs, t, arcLengthFractions).getTime() - depMs
              hours = Math.floor(elapsedMs / 3600000)
              minutes = Math.floor((elapsedMs % 3600000) / 60000)
            } else {
              const elapsedMs = t * flightDurationMs
              hours = Math.floor(elapsedMs / 3600000)
              minutes = Math.floor((elapsedMs % 3600000) / 60000)
            }

            preCalculatedTransitions.push({
              index: i,
              t: t,
              time: `${hours}h ${minutes}m`,
              type: isDaylight ? 'sunrise' : 'sunset'
            })
            lastWasDaylight = isDaylight
          }
        }

        // Group consecutive segments by day/night
        const segments = []
        let currentSegment = {
          startIndex: 0,
          endIndex: 0,
          inDaylight: segmentData[0].inDaylight
        }

        for (let i = 1; i < segmentData.length; i++) {
          if (segmentData[i].inDaylight === currentSegment.inDaylight) {
            currentSegment.endIndex = i
          } else {
            currentSegment.endIndex = i
            segments.push(currentSegment)
            currentSegment = {
              startIndex: i,
              endIndex: i,
              inDaylight: segmentData[i].inDaylight
            }
          }
        }
        currentSegment.endIndex = numPoints - 1
        segments.push(currentSegment)

        // Distance-based and viewport scaling
        const { scaleFactor } = getFlightScale(flightResults.distance)
        const vScale = viewportScaleRef.current
        const elementScale = scaleFactor * vScale
        flightGroup.userData.routePoints = points
        flightGroup.userData.scaleFactor = scaleFactor
        flightGroup.userData.elementScale = elementScale
        flightGroup.userData.isCallsignMode = !!callsignCPs

        // Create the thin gray base path
        const thinTubeGeometry = new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(points),
          points.length,
          0.002 * elementScale,
          12,
          false
        )
        const thinTubeMaterial = new THREE.MeshBasicMaterial({ 
          color: 0xffffff,
          transparent: true,
          opacity: 0.3
        })
        const thinTube = new THREE.Mesh(thinTubeGeometry, thinTubeMaterial)
        flightGroup.add(thinTube)

        // Store points for animated thick tube
        flightGroup.userData.routeCurve = new THREE.CatmullRomCurve3(points)
        flightGroup.userData.segmentData = segmentData
        flightGroup.userData.preCalculatedColorsColor = preCalculatedColorsColor
        flightGroup.userData.preCalculatedColorsBW = preCalculatedColorsBW
        flightGroup.userData.preCalculatedTransitions = preCalculatedTransitions

        // === Pre-build full progress tube (revealed via drawRange during animation) ===
        const fullProgressPoints = []
        const fullNumSamples = 800
        for (let i = 0; i <= fullNumSamples; i++) {
          const frac = i / fullNumSamples
          const fp = callsignCPs
            ? flightGroup.userData.routeCurve.getPointAt(frac)
            : flightGroup.userData.routeCurve.getPoint(frac)
          if (callsignCPs) fp.normalize().multiplyScalar(radius)
          fullProgressPoints.push(fp)
        }

        const fullTubeSegments = Math.min(fullProgressPoints.length * 2, 1600)
        const fullTubeGeo = new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(fullProgressPoints),
          fullTubeSegments,
          0.006 * elementScale,
          12,
          false
        )

        // Build color arrays for both modes
        const totalVerts = fullTubeGeo.attributes.position.count
        const vertsPerSample = totalVerts / fullProgressPoints.length

        const fullColorArrColor = new Float32Array(totalVerts * 3)
        const fullColorArrBW = new Float32Array(totalVerts * 3)

        for (let i = 0; i < totalVerts; i++) {
          // Map vertex to its position along the path (0–1)
          const pathT = (i / vertsPerSample) / fullProgressPoints.length
          
          // Interpolate into the pre-calculated color array
          const exactIndex = pathT * preCalculatedColorsColor.length
          const lo = Math.min(Math.floor(exactIndex), preCalculatedColorsColor.length - 1)
          const hi = Math.min(lo + 1, preCalculatedColorsColor.length - 1)
          const frac = exactIndex - lo

          // Color mode
          const cLo = preCalculatedColorsColor[lo]
          const cHi = preCalculatedColorsColor[hi]
          fullColorArrColor[i * 3]     = cLo.r + (cHi.r - cLo.r) * frac
          fullColorArrColor[i * 3 + 1] = cLo.g + (cHi.g - cLo.g) * frac
          fullColorArrColor[i * 3 + 2] = cLo.b + (cHi.b - cLo.b) * frac

          // BW mode
          const bLo = preCalculatedColorsBW[lo]
          const bHi = preCalculatedColorsBW[hi]
          fullColorArrBW[i * 3]     = bLo.r + (bHi.r - bLo.r) * frac
          fullColorArrBW[i * 3 + 1] = bLo.g + (bHi.g - bLo.g) * frac
          fullColorArrBW[i * 3 + 2] = bLo.b + (bHi.b - bLo.b) * frac
        }

        // Apply initial color mode
        const initialColorArr = isBWModeRef.current ? fullColorArrBW : fullColorArrColor
        fullTubeGeo.setAttribute('color', new THREE.BufferAttribute(initialColorArr.slice(), 3))
        fullTubeGeo.setDrawRange(0, 0)

        const fullTubeMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true })  // transparent only so that it's drawn after the aurora
        const fullTube = new THREE.Mesh(fullTubeGeo, fullTubeMat)
        flightGroup.add(fullTube)
        progressTubeRef.current = fullTube

        // Store color arrays for BW switching
        flightGroup.userData.fullColorArrayColor = fullColorArrColor
        flightGroup.userData.fullColorArrayBW = fullColorArrBW

        // Build moon visibility path (Layer 2)
        // Offset and glow width were tuned on long-haul (elementScale ≈ 1) and
        // scale with the flight like every other path element.
        const MOON_PATH_OFFSET = 0.035
        const MOON_GLOW_WIDTH   = 0.020
        const MOON_GLOW_FALLOFF = 2.30
        const MOON_GLOW_OPACITY = 2.00
        const MOON_GLOW_COLOR   = 0xd9dde4
        // Paper mode: the glow becomes a solid band with stepped widths (hard edges,
        // no gradient). Intensity (viewability × brightness) below the floor shows
        // only a thin line; above it, MOON_PAPER_STEPS equal bands map linearly to
        // half-widths between MIN and MAX.
        const MOON_PAPER_STEPS    = 5
        const MOON_PAPER_FLOOR    = 0.1
        const MOON_PAPER_MIN_HALF = 0.003
        const MOON_PAPER_MAX_HALF = 0.014
        const MOON_PAPER_COLOR    = 0xffffff
        const moonPaperLevel = (x) => x < MOON_PAPER_FLOOR
          ? 0
          : Math.min(MOON_PAPER_STEPS, 1 + Math.floor((x - MOON_PAPER_FLOOR) / ((0.9 - MOON_PAPER_FLOOR) / MOON_PAPER_STEPS)))
        const moonPaperHalfWidth = (level) => level === 0
          ? 0
          : (MOON_PAPER_MIN_HALF + (MOON_PAPER_MAX_HALF - MOON_PAPER_MIN_HALF) * (level - 1) / (MOON_PAPER_STEPS - 1)) * elementScale
        const SMOOTHING_WINDOW = 15 // Odd, centred — for flight mode only
        if (flightResults?.moonData?.perPoint) {
          const { perPoint } = flightResults.moonData
          const routeCurve = flightGroup.userData.routeCurve
          const segments = []
          const totalPoints = perPoint.length

          // Build segments where moon is visible and side is consistent
          let currentSegment = null

          for (let i = 0; i < perPoint.length; i++) {
            const pointData = perPoint[i]

            if (pointData.visible && pointData.side) {
              // Get position on curve
              const t = i / (perPoint.length - 1)
              const point = callsignCPs ? routeCurve.getPointAt(t) : routeCurve.getPoint(t)
              const tangent = callsignCPs ? routeCurve.getTangentAt(t) : routeCurve.getTangent(t)

              // Calculate lateral offset
              const up = point.clone().normalize()
              const right = new THREE.Vector3().crossVectors(tangent.normalize(), up).normalize()
              const sign = pointData.side === 'right' ? +1 : -1
              const parallelPoint = point.clone().add(right.multiplyScalar(sign * MOON_PATH_OFFSET * elementScale))

              // Start new segment or continue current
              if (!currentSegment || currentSegment.side !== pointData.side) {
                if (currentSegment) {
                  segments.push(currentSegment)
                }
                currentSegment = {
                  side: pointData.side,
                  points: [parallelPoint],
                  indices: [i],
                  startIndex: i,
                  endIndex: i
                }
              } else {
                currentSegment.points.push(parallelPoint)
                currentSegment.indices.push(i)
                currentSegment.endIndex = i
              }
            } else {
              // Moon not visible or no side - break segment
              if (currentSegment) {
                segments.push(currentSegment)
                currentSegment = null
              }
            }
          }

          // Push final segment if exists
          if (currentSegment) {
            segments.push(currentSegment)
          }

          // Create line geometry for each segment
          const moonPathGroup = new THREE.Group()
          segments.forEach(segment => {
            if (segment.points.length >= 2) {
              // Flight-mode-only smoothing pass (real flight data is jaggier)
              let pointsToUse = segment.points
              if (callsignCPs) {
                const halfWindow = Math.floor(SMOOTHING_WINDOW / 2) // 7 for window of 15
                const smoothedPoints = []

                for (let i = 0; i < segment.points.length; i++) {
                  // Clamp window to segment boundaries
                  const windowStart = Math.max(0, i - halfWindow)
                  const windowEnd = Math.min(segment.points.length - 1, i + halfWindow)

                  // Average x, y, z independently over the window
                  let sumX = 0, sumY = 0, sumZ = 0
                  let count = 0
                  for (let j = windowStart; j <= windowEnd; j++) {
                    sumX += segment.points[j].x
                    sumY += segment.points[j].y
                    sumZ += segment.points[j].z
                    count++
                  }

                  smoothedPoints.push(new THREE.Vector3(
                    sumX / count,
                    sumY / count,
                    sumZ / count
                  ))
                }

                pointsToUse = smoothedPoints
              }

              const geometry = new THREE.BufferGeometry().setFromPoints(pointsToUse)

              const colors = new Float32Array(segment.points.length * 4)
              for (let j = 0; j < segment.points.length; j++) {
                const pointIndex = segment.indices[j]
                const viewability = perPoint[pointIndex].viewability
                colors[j * 4 + 0] = 1
                colors[j * 4 + 1] = 1
                colors[j * 4 + 2] = 1
                colors[j * 4 + 3] = viewability
              }
              geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4))

              const material = new THREE.LineBasicMaterial({
                vertexColors: true,
                transparent: true
              })
              material.vertexAlphas = true // Required for Three.js r182+

              const line = new THREE.Line(geometry, material)

              // Tag with progress fractions for synced reveal
              line.userData.startFraction = segment.startIndex / (totalPoints - 1)
              line.userData.endFraction = segment.endIndex / (totalPoints - 1)
              line.userData.pointCount = segment.points.length
              line.userData.mode = 'colour'

              moonPathGroup.add(line)

              // Build billboarded ribbon glow alongside base line
              const rn = pointsToUse.length
              const rPositions = new Float32Array(rn * 2 * 3)
              const rTangents  = new Float32Array(rn * 2 * 3)
              const rSides     = new Float32Array(rn * 2)
              const rAlphas    = new Float32Array(rn * 2)

              for (let ri = 0; ri < rn; ri++) {
                let tg
                if (ri === 0) {
                  tg = pointsToUse[1].clone().sub(pointsToUse[0])
                } else if (ri === rn - 1) {
                  tg = pointsToUse[ri].clone().sub(pointsToUse[ri - 1])
                } else {
                  tg = pointsToUse[ri + 1].clone().sub(pointsToUse[ri - 1])
                }
                tg.normalize()

                const rp = pointsToUse[ri]
                const perPointIndex = segment.indices[Math.min(ri, segment.indices.length - 1)]
                const pd = perPoint[perPointIndex]
                const alphaVal = pd.viewability * pd.brightness

                for (let s = 0; s < 2; s++) {
                  const o = ri * 2 + s
                  rPositions[o * 3]     = rp.x
                  rPositions[o * 3 + 1] = rp.y
                  rPositions[o * 3 + 2] = rp.z
                  rTangents[o * 3]      = tg.x
                  rTangents[o * 3 + 1]  = tg.y
                  rTangents[o * 3 + 2]  = tg.z
                  rSides[o]   = s === 0 ? -1 : 1
                  rAlphas[o]  = alphaVal
                }
              }

              const ribbonIndices = []
              for (let ri = 0; ri < rn - 1; ri++) {
                const aL = ri * 2, aR = ri * 2 + 1
                const bL = (ri + 1) * 2, bR = (ri + 1) * 2 + 1
                ribbonIndices.push(aL, aR, bL)
                ribbonIndices.push(aR, bR, bL)
              }

              const ribbonGeom = new THREE.BufferGeometry()
              ribbonGeom.setAttribute('position', new THREE.BufferAttribute(rPositions, 3))
              ribbonGeom.setAttribute('vTangent', new THREE.BufferAttribute(rTangents, 3))
              ribbonGeom.setAttribute('side',     new THREE.BufferAttribute(rSides, 1))
              ribbonGeom.setAttribute('vAlpha',   new THREE.BufferAttribute(rAlphas, 1))
              ribbonGeom.setIndex(ribbonIndices)

              const ribbonColorVec = new THREE.Color(MOON_GLOW_COLOR)
              const ribbonMat = new THREE.ShaderMaterial({
                uniforms: {
                  uWidth:   { value: MOON_GLOW_WIDTH * elementScale },
                  uFalloff: { value: MOON_GLOW_FALLOFF },
                  uScale:   { value: MOON_GLOW_OPACITY },
                  uColor:   { value: new THREE.Vector3(ribbonColorVec.r, ribbonColorVec.g, ribbonColorVec.b) }
                },
                vertexShader: `
                  attribute vec3 vTangent;
                  attribute float side;
                  attribute float vAlpha;
                  varying float vAlphaV;
                  varying float vU;
                  uniform float uWidth;
                  void main() {
                    vec4 worldPos = modelMatrix * vec4(position, 1.0);
                    vec3 viewDir  = normalize(cameraPosition - worldPos.xyz);
                    vec3 worldTan = normalize(mat3(modelMatrix) * vTangent);
                    vec3 right    = normalize(cross(worldTan, viewDir));
                    vec3 offsetPos = worldPos.xyz + right * side * uWidth;
                    vAlphaV = vAlpha;
                    vU = side;
                    gl_Position = projectionMatrix * viewMatrix * vec4(offsetPos, 1.0);
                  }
                `,
                fragmentShader: `
                  varying float vAlphaV;
                  varying float vU;
                  uniform float uFalloff;
                  uniform float uScale;
                  uniform vec3 uColor;
                  void main() {
                    float intensity = pow(1.0 - abs(vU), uFalloff);
                    float a = intensity * vAlphaV * uScale;
                    if (a <= 0.0) discard;
                    gl_FragColor = vec4(uColor, a);
                  }
                `,
                transparent: true,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide
              })

              const ribbonMesh = new THREE.Mesh(ribbonGeom, ribbonMat)
              ribbonMesh.userData.startFraction = segment.startIndex / (totalPoints - 1)
              ribbonMesh.userData.endFraction   = segment.endIndex   / (totalPoints - 1)
              ribbonMesh.userData.pointCount    = pointsToUse.length
              ribbonMesh.userData.indexCount    = ribbonGeom.index.count
              ribbonMesh.userData.mode          = 'colour'
              moonPathGroup.add(ribbonMesh)

              // Paper mode (built up front, like the BW path palette, so switching
              // mode never rebuilds geometry)
              const paperColor = new THREE.Color(MOON_PAPER_COLOR)
              const levels = []
              for (let ri = 0; ri < rn; ri++) {
                const pd = perPoint[segment.indices[Math.min(ri, segment.indices.length - 1)]]
                levels.push(moonPaperLevel(pd.viewability * pd.brightness))
              }

              // Thin line only where the moon is too faint for a block
              const paperLineGeom = new THREE.BufferGeometry().setFromPoints(pointsToUse)
              const paperLineColors = new Float32Array(rn * 4)
              for (let ri = 0; ri < rn; ri++) {
                const pd = perPoint[segment.indices[Math.min(ri, segment.indices.length - 1)]]
                paperLineColors[ri * 4 + 0] = paperColor.r
                paperLineColors[ri * 4 + 1] = paperColor.g
                paperLineColors[ri * 4 + 2] = paperColor.b
                paperLineColors[ri * 4 + 3] = levels[ri] === 0 ? pd.viewability * 0.8 : 0
              }
              paperLineGeom.setAttribute('color', new THREE.BufferAttribute(paperLineColors, 4))
              const paperLineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true })
              paperLineMat.vertexAlphas = true
              const paperLine = new THREE.Line(paperLineGeom, paperLineMat)
              paperLine.userData.startFraction = line.userData.startFraction
              paperLine.userData.endFraction   = line.userData.endFraction
              paperLine.userData.pointCount    = rn
              paperLine.userData.mode          = 'paper'
              moonPathGroup.add(paperLine)

              // Stepped band: camera-facing strip over every sample (zero width where
              // level 0, so draw-range reveal stays proportional). At each level change
              // the vertex pair is repeated with the new width, giving a hard step.
              const bPos = [], bTan = [], bSide = [], bHalf = []
              const pushPair = (ri, half) => {
                const bp = pointsToUse[ri]
                const bt = rTangents.subarray(ri * 6, ri * 6 + 3)
                for (let s = 0; s < 2; s++) {
                  bPos.push(bp.x, bp.y, bp.z)
                  bTan.push(bt[0], bt[1], bt[2])
                  bSide.push(s === 0 ? -1 : 1)
                  bHalf.push(half)
                }
              }
              for (let ri = 0; ri < rn; ri++) {
                if (ri > 0 && levels[ri] !== levels[ri - 1]) pushPair(ri, moonPaperHalfWidth(levels[ri - 1]))
                pushPair(ri, moonPaperHalfWidth(levels[ri]))
              }
              const bandPairs = bPos.length / 6
              const bandIndices = []
              for (let q = 0; q < bandPairs - 1; q++) {
                const aL = q * 2, aR = q * 2 + 1, bL = (q + 1) * 2, bR = (q + 1) * 2 + 1
                bandIndices.push(aL, aR, bL, aR, bR, bL)
              }
              const bandGeom = new THREE.BufferGeometry()
              bandGeom.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3))
              bandGeom.setAttribute('vTangent', new THREE.Float32BufferAttribute(bTan, 3))
              bandGeom.setAttribute('side',     new THREE.Float32BufferAttribute(bSide, 1))
              bandGeom.setAttribute('halfWidth', new THREE.Float32BufferAttribute(bHalf, 1))
              bandGeom.setIndex(bandIndices)

              const bandMat = new THREE.ShaderMaterial({
                uniforms: {
                  uColor: { value: new THREE.Vector3(paperColor.r, paperColor.g, paperColor.b) }
                },
                vertexShader: `
                  attribute vec3 vTangent;
                  attribute float side;
                  attribute float halfWidth;
                  void main() {
                    vec4 worldPos = modelMatrix * vec4(position, 1.0);
                    vec3 viewDir  = normalize(cameraPosition - worldPos.xyz);
                    vec3 worldTan = normalize(mat3(modelMatrix) * vTangent);
                    vec3 right    = normalize(cross(worldTan, viewDir));
                    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos.xyz + right * side * halfWidth, 1.0);
                  }
                `,
                fragmentShader: `
                  uniform vec3 uColor;
                  void main() {
                    gl_FragColor = vec4(uColor, 1.0);
                  }
                `,
                side: THREE.DoubleSide
              })

              const bandMesh = new THREE.Mesh(bandGeom, bandMat)
              bandMesh.userData.startFraction = ribbonMesh.userData.startFraction
              bandMesh.userData.endFraction   = ribbonMesh.userData.endFraction
              bandMesh.userData.pointCount    = bandPairs
              bandMesh.userData.indexCount    = bandGeom.index.count
              bandMesh.userData.mode          = 'paper'
              moonPathGroup.add(bandMesh)
            }
          })

          moonPathGroup.visible = showMoonPathRef.current
          flightGroup.add(moonPathGroup)
          moonVisibilityPathRef.current = moonPathGroup
        }

        // Pre-create transition labels and rings
        const transitionCurve = flightGroup.userData.routeCurve
        preCalculatedTransitions.forEach((trans, idx) => {
          // Compute right-hand side vector relative to direction of travel
          const tPoint = callsignCPs ? transitionCurve.getPointAt(trans.t) : transitionCurve.getPoint(trans.t)
          const tNormal = tPoint.clone().normalize()
          const tTangent = (callsignCPs ? transitionCurve.getTangentAt(trans.t) : transitionCurve.getTangent(trans.t)).normalize()
          const tBinormal = new THREE.Vector3().crossVectors(tTangent, tNormal).normalize()

          // Geographic heuristic: choose side based on path orientation
          const horizontalMag = Math.sqrt(tTangent.x * tTangent.x + tTangent.z * tTangent.z)
          const isNorthSouth = Math.abs(tTangent.y) > horizontalMag * 0.7

          if (isNorthSouth) {
            // Path runs mostly north-south: place label to the east side
            if (tBinormal.x < 0) tBinormal.negate()
          } else {
            // Path runs mostly east-west: place label to the north side
            if (tBinormal.y < 0) tBinormal.negate()
          }

          // If a previous transition is very close (<5% of curve), alternate sides
          if (idx > 0 && Math.abs(trans.t - preCalculatedTransitions[idx - 1].t) < 0.05) {
            tBinormal.negate()
          }

          // Create the ring (torus) at transition point
          const ringGeometry = new THREE.TorusGeometry(0.008 * elementScale, 0.002 * elementScale, 8, 32)
          const ringMaterial = new THREE.MeshBasicMaterial({
            color: isBWMode ? 0x1a1a1a : 0xffffff,
            transparent: true,
            opacity: 0
          })
          const ring = new THREE.Mesh(ringGeometry, ringMaterial)
          ring.visible = false
          ring.userData.transitionT = trans.t
          flightGroup.add(ring)

          // Create the label with icon
          createTransitionLabelTexture(trans.time, trans.type, isBWMode).then(texture => {
            sprite.material.map = texture
            sprite.material.needsUpdate = true
          })

          const texture = new THREE.CanvasTexture(document.createElement('canvas'))
          const material = new THREE.SpriteMaterial({
            map: texture,
            sizeAttenuation: true,
            depthTest: true
          })
          const sprite = new THREE.Sprite(material)
          sprite.scale.set((isMobile ? 0.22 : 0.17) * elementScale, (isMobile ? 0.08 : 0.06) * elementScale, 1)
          sprite.visible = false

          sprite.userData.transitionT = trans.t
          sprite.userData.transitionIndex = trans.index
          sprite.userData.timeText = trans.time
          sprite.userData.transitionType = trans.type  // 'sunrise' or 'sunset'
          sprite.userData.ring = ring  // Link ring to label
          sprite.userData.binormalDirection = tBinormal.clone()

          flightGroup.add(sprite)
          transitionLabelsRef.current.push(sprite)
        })    

        // Add airport markers (dots)
        const dotGeometry = new THREE.SphereGeometry(0.01 * elementScale, 16, 16)
        const dotMaterial = new THREE.MeshBasicMaterial({ color: isBWMode ? 0x1a1a1a : 0xe0e0e0 })
      
      const departureDot = new THREE.Mesh(dotGeometry, dotMaterial)
      departureDot.position.copy(latLonToVector3(departure.lat, departure.lon, 2.01))
      flightGroup.add(departureDot)
      
      const arrivalDot = new THREE.Mesh(dotGeometry, dotMaterial)
      arrivalDot.position.copy(latLonToVector3(arrival.lat, arrival.lon, 2.01))
      flightGroup.add(arrivalDot)

      // Determine label placement direction based on flight path orientation
      // Labels go on the opposite side of the dot from the path direction
      let departureLabelSouth, arrivalLabelSouth

      if (callsignSourceCurve) {
        // In callsign mode, sample the actual curve direction near each airport
        // Use ~5% along the curve for departure direction, ~95% for arrival direction
        const depSample = callsignSourceCurve.getPointAt(0.05)
        const depStart = callsignSourceCurve.getPointAt(0)
        const depLatDiff = Math.asin(depSample.y / 2.01) - Math.asin(depStart.y / 2.01)

        const arrSample = callsignSourceCurve.getPointAt(0.95)
        const arrEnd = callsignSourceCurve.getPointAt(1)
        const arrLatDiff = Math.asin(arrEnd.y / 2.01) - Math.asin(arrSample.y / 2.01)

        // For departure: if path heads north, place label south (and vice versa)
        const depLonDiff = Math.atan2(depSample.x, depSample.z) - Math.atan2(depStart.x, depStart.z)
        const isDepEastWest = Math.abs(depLatDiff) < Math.abs(depLonDiff) * 0.3
        departureLabelSouth = isDepEastWest || depLatDiff > 0

        // For arrival: if path arrives from south (heading north), place label south
        const arrLonDiff = Math.atan2(arrEnd.x, arrEnd.z) - Math.atan2(arrSample.x, arrSample.z)
        const isArrEastWest = Math.abs(arrLatDiff) < Math.abs(arrLonDiff) * 0.3
        arrivalLabelSouth = isArrEastWest || arrLatDiff < 0
      } else {
        const { isDepartureSouth, isArrivalSouth } = labelSides(departure, arrival)
        departureLabelSouth = isDepartureSouth
        arrivalLabelSouth = isArrivalSouth
      }

        const createLabels = async () => {
          // Delay to ensure isBWMode state is current after toggle
          // (prevents race condition with useEffect execution order)
          await new Promise(resolve => setTimeout(resolve, 0))
          
          const label = { isBW: isBWModeRef.current, isMobile, scale: elementScale }
          const departureLabel = await createAirportLabel({ ...label, code: departureCode, lat: departure.lat, lon: departure.lon, type: 'departure', isSouth: departureLabelSouth })
          flightGroup.add(departureLabel)
          departureLabelRef.current = departureLabel

          const arrivalLabel = await createAirportLabel({ ...label, code: arrivalCode, lat: arrival.lat, lon: arrival.lon, type: 'arrival', isSouth: arrivalLabelSouth })
          flightGroup.add(arrivalLabel)
          arrivalLabelRef.current = arrivalLabel

        sceneRef.current.add(flightGroup)
        flightLineRef.current = flightGroup
        hasFlightPathRef.current = true
      }

      createLabels()

      }, [flightPath, flightResults, departureTime, departureCode, arrivalCode])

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

      const material = new THREE.PointsMaterial({
        vertexColors: true,
        size: isBWMode ? 2.5 : 2.3,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0,  // Start invisible
        map: circleTexture,
        alphaMap: circleTexture,
        alphaTest: 0.5
      })

      const points = new THREE.Points(geometry, material)
      points.name = 'airportDots'
      sceneRef.current.add(points)

      // Fade in animation
      animateValue(0, 0.8, (v) => {
        material.opacity = v
      })
      
    }, [showAirports, airports, isBWMode])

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
                  opacity: 0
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
                    opacity: 0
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
            opacity: 0.8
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
        if (!showFirRegions || !tooltipRef.current || !cameraRef.current || !sceneRef.current) {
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
        // With both layers on, the airspace is the one named
        if (!showTimezones || showFirRegions || !tooltipRef.current || !cameraRef.current || !sceneRef.current) {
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
            const flight = hasFlightPathRef.current ? flightDataRef.current : null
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

      const removeWings = () => {
        const wings = auroraWingsRef.current
        if (!wings) return
        wings.mesh.removeFromParent()
        wings.dispose()
        auroraWingsRef.current = null
      }

      const drawWings = (activity) => {
        const { points, times } = samplePath(flight, callsignControlPointsRef.current, ROUTE_CURVE_TENSION, AURORA_SAMPLES)
        const samples = seeAlong(points, times, activity.series && (ms => kpAt(activity.series, ms)))
        const km = flightResults.distance
        const wings = createAuroraWings({ samples, km, scale: getFlightScale(km).scaleFactor * viewportScaleRef.current })
        wings.setPaper(isBWModeRef.current)
        wings.mesh.renderOrder = -0.5  // over the oval, under the path
        sceneRef.current.add(wings.mesh)
        wings.setOpacity(auroraShownRef.current)
        wings.mesh.visible = auroraShownRef.current > 0
        auroraWingsRef.current = wings
        return wings
      }

      const load = async () => {
        const start = flight ? flight.departureTime.getTime() : Date.now()
        const [activity, hasTables] = await Promise.all([
          isOpening ? typicalAurora(openingDeparture ?? Date.now()) : loadAuroraActivity(start, start + (flight?.flightDurationMs ?? 0)),
          loadAuroraTables().then(() => true, () => false),
        ])
        if (!isCurrent || !sceneRef.current) return
        const isFirst = !auroraWingsRef.current
        removeWings()
        const wings = flight && hasTables ? drawWings(activity) : null
        const shown = auroraActivityRef.current = { previous: auroraActivityRef.current.current, current: activity, mix: 0 }
        easing = animateValue(0, 1, value => {
          shown.mix = value
          if (isFirst) wings?.setOpacity(value * auroraShownRef.current)
        })
        setAuroraNote({ flightResults, isOpening, label: activity.label })
      }

      load()
      const timer = setInterval(load, AURORA_REFRESH_MS)
      return () => {
        isCurrent = false
        clearInterval(timer)
        easing?.cancel()
        auroraActivityRef.current.mix = 1
        removeWings()
      }
    }, [flightResults, isOpening, openingDeparture])

    // Aurora layer: the oval and the strokes along the path. Not drawn at all while it is off
    useEffect(() => {
      const start = auroraShownRef.current
      const easing = animateValue(start, showAurora ? 1 : 0, value => {
        auroraShownRef.current = value
        setAuroraOpacity(1)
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

    // Moon visibility path toggle (affects the 3D path only, not the moon stat)
    useEffect(() => {
      showMoonPathRef.current = showMoonPath
      if (moonVisibilityPathRef.current) {
        moonVisibilityPathRef.current.visible = showMoonPath
      }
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

    useEffect(() => {
      if (!isPlaying || !flightDataRef.current) return
      
      // Get flight distance in km from flightResults
      const flightDistanceKm = flightResults ? parseFloat(flightResults.distance) : 5000
      
      // Define speed in km per second of animation
      // Slower for short flights so the animation doesn't feel rushed
      // 400 km/s above 2000km, scaling down to 150 km/s for very short flights
      const kmPerSecond = flightDistanceKm >= 2000 ? 400 : 
        150 + (250 * Math.max(0, (flightDistanceKm - 200) / 1800))
      
      // Calculate total animation duration based on distance
      const animationDurationMs = (flightDistanceKm / kmPerSecond) * 1000
      
      // The animation loop does the rest
      playbackMsRef.current = animationDurationMs

      return () => {
        playbackMsRef.current = null
        // The panel follows a little behind the plane; line them up when playback stops
        setAnimationProgress(animationProgressRef.current)
      }
    }, [isPlaying, flightResults])

    // Keyboard controls for animation
    useEffect(() => {
      const handleKeyPress = (e) => {

          // Ignore keyboard shortcuts when typing in input fields
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
          return
        }

        // Leave browser shortcuts (Cmd+F, Ctrl+L, ...) alone
        if (e.metaKey || e.ctrlKey || e.altKey) return
        
        // The space bar flips a switch reached with the Tab key
        if (e.code === 'Space' && e.target.getAttribute?.('role') === 'switch') return

        // Only respond to spacebar when there's a flight
        if (e.code === 'Space' && hasFlightPathRef.current) {
          e.preventDefault()
          
          if (animationProgressRef.current >= 1) {
            setAnimationProgress(0)
            animationProgressRef.current = 0
            setShowFlightStats(true)
          }
          
          if (!isPlayingRef.current) {
            setShowFlightStats(false)
          }
          
          setIsPlaying(prev => !prev)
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

        // T for timezones toggle
        if (e.key === 't' || e.key === 'T') {
          setShowTimezones(prev => !prev)
        }

        // G for graticule toggle
        if (e.key === 'g' || e.key === 'G') {
          setShowGraticule(prev => !prev)
        }

        // F for FIR regions toggle
        if (e.key === 'f' || e.key === 'F') {
          setShowFirRegions(prev => !prev)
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

    // To above the middle of the flight (on phones above the departure), a little to the south
    const centerCameraOnFlight = (departure, arrival, flightDistance) => {
      const camera = cameraRef.current
      const controls = controlsRef.current
      if (!camera || !controls) return
      cameraMoveRef.current?.cancel()
      let isCancelled = false
      cameraMoveRef.current = { cancel: () => { isCancelled = true } }

      const { cameraRadius, scaleFactor } = getFlightScale(flightDistance)
      const radius = cameraRadius

      // Widen OrbitControls limits to allow smooth transition from current to target distance
      const currentDistance = camera.position.length()
      controls.minDistance = Math.min(currentDistance, cameraRadius) - 0.2
      controls.maxDistance = Math.max(currentDistance, cameraRadius) + 0.2

      const above = latLonToVector3(departure.lat, departure.lon, 1)
      if (!isMobile) above.add(latLonToVector3(arrival.lat, arrival.lon, 1)).normalize()
      const tiltAngle = (10 * scaleFactor) * Math.PI / 180
      const south = new THREE.Vector3(0, -1, 0)
      const east = new THREE.Vector3().crossVectors(above, south).normalize()
      const actualSouth = new THREE.Vector3().crossVectors(east, above).normalize()
      const targetPosition = above.multiplyScalar(Math.cos(tiltAngle)).addScaledVector(actualSouth, Math.sin(tiltAngle)).setLength(radius)

      // Smooth animation to target position
      const startPosition = camera.position.clone()
      const startRadius = camera.position.length()
      const duration = 1500
      const startTime = Date.now()

      const startBump = bumpFromRadius(startRadius)
      const endBump = bumpFromRadius(radius)
      targetBumpScaleRef.current = endBump

      const animateCamera = () => {
        if (isCancelled) return
        const elapsed = Date.now() - startTime
        const progress = Math.min(elapsed / duration, 1)

        const eased = progress < 0.5
          ? 2 * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 2) / 2

        // Spherical interpolation (slerp) - maintain constant distance from origin
        const startNormal = startPosition.clone().normalize()
        const targetNormal = targetPosition.clone().normalize()

        // Calculate angle between start and target
        const angle = startNormal.angleTo(targetNormal)

        // Interpolate distance from current to target
        const currentRadius = startRadius + (radius - startRadius) * eased

        // Interpolate bump scale with camera distance
        if (!isBWMode && earthMaterialRef.current) {
          earthMaterialRef.current.bumpScale = startBump + (endBump - startBump) * eased
        }

        // Handle edge case where positions are identical or opposite
        if (angle < 0.0001) {
          camera.position.copy(startNormal.clone().multiplyScalar(currentRadius))
        } else if (angle > Math.PI - 0.0001) {
          // Positions are opposite - use linear interpolation
          camera.position.lerpVectors(startPosition, targetPosition, eased)
        } else {
          // Normal case - use spherical interpolation
          const axis = new THREE.Vector3().crossVectors(startNormal, targetNormal).normalize()
          const quaternion = new THREE.Quaternion().setFromAxisAngle(axis, angle * eased)
          const interpolatedNormal = startNormal.clone().applyQuaternion(quaternion)

          // Apply interpolated radius (smooth zoom)
          camera.position.copy(interpolatedNormal.multiplyScalar(currentRadius))
        }

        camera.lookAt(0, 0, 0)
        controls.update()

        if (progress < 1) {
          requestAnimationFrame(animateCamera)
        } else {
          // Tighten OrbitControls limits to final distance
          controls.minDistance = cameraRadius - 0.2
          controls.maxDistance = cameraRadius + 0.2
        }
      }

      animateCamera()
    }

    const calculateFlight = () => {
      callsignControlPointsRef.current = null
      callsignArcLengthFractionsRef.current = null
      setPlayedFlight(null)

      if (!airports) {
        return
      }
      
      const departure = airports[departureCode]
      const arrival = airports[arrivalCode]
      
      if (!departure) {
        return
      }
      
      if (!arrival) {
        return
      }
      
      
      // Calculate great circle distance
      const lat1 = departure.lat * Math.PI / 180
      const lon1 = departure.lon * Math.PI / 180
      const lat2 = arrival.lat * Math.PI / 180
      const lon2 = arrival.lon * Math.PI / 180
      
      const earthRadius = 6371 // km
      const angularDistance = Math.acos(
        Math.sin(lat1) * Math.sin(lat2) + 
        Math.cos(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1)
      )
      const distance = earthRadius * angularDistance
      
      const flightDurationHours = estimateFlightHours(distance)
      const flightDurationMs = flightDurationHours * 60 * 60 * 1000
      
      
      // Sample points along the route and check daylight
      const numSamples = 2000
      let daylightSegments = 0
      const flightPoints = []

      for (let i = 0; i < numSamples; i++) {  // Changed to < instead of <=
        const fraction = (i + 0.5) / numSamples  // Sample at midpoint of each segment

        // Calculate position along route
        const a = Math.sin((1 - fraction) * angularDistance) / Math.sin(angularDistance)
        const b = Math.sin(fraction * angularDistance) / Math.sin(angularDistance)

        const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2)
        const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2)
        const z = a * Math.sin(lat1) + b * Math.sin(lat2)

        const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI
        const lon = Math.atan2(y, x) * 180 / Math.PI

        // Calculate time at this point
        const timeAtPoint = new Date(departureTime.getTime() + fraction * flightDurationMs)

        // Store for moon computation
        flightPoints.push({ lat, lon, time: timeAtPoint })

        // Check if in daylight
        const inDaylight = isPointInDaylight(lat, lon, timeAtPoint)

        if (inDaylight) {
          daylightSegments++
        }
      }

      // Convert segment counts to time
      const totalFlightMins = Math.round(flightDurationHours * 60)
      const daylightTotalMins = Math.round((daylightSegments / numSamples) * totalFlightMins)
      const darknessTotalMins = totalFlightMins - daylightTotalMins

      // Convert back to hours:minutes
      const totalDurationHours = Math.floor(totalFlightMins / 60)
      const totalDurationMins = totalFlightMins % 60

      const daylightHours = Math.floor(daylightTotalMins / 60)
      const daylightMins = daylightTotalMins % 60

      const darknessHours = Math.floor(darknessTotalMins / 60)
      const darknessMins = darknessTotalMins % 60

      // Compute moon visibility
      const moonData = computeMoonSummary(flightPoints, departureTime.getTime(), flightDurationMs)

      const results = {
        distance: Math.round(distance),
        duration: flightDurationHours.toFixed(1),
        durationHours: totalDurationHours,
        durationMins: totalDurationMins,
        daylightHours,
        daylightMins,
        darknessHours,
        darknessMins,
        moonData
      }
      
      setFlightResults(results)
      setFollowPlaneMode(true)
      setIsPanelCollapsed(true)
      setShowFlightStats(true)

      // Trigger flight path drawing
      setFlightPath({ departure, arrival })

      // Store flight data for animation
      flightDataRef.current = {
        departure,
        arrival,
        departureTime,
        flightDurationMs
      }

      // Reset animation progress when new flight is calculated
      setAnimationProgress(0)
      animationProgressRef.current = 0

      // Center camera on flight path
      centerCameraOnFlight(departure, arrival, distance)

      // Scale plane icon for flight distance
      const { scaleFactor } = getFlightScale(distance)
      const planeScale = scaleFactor * viewportScaleRef.current * (isMobile ? 1 : 1.2)
      if (planeIconRef.current) {
        planeIconRef.current.scale.set(planeScale, 1, planeScale)
      }

      // Stop auto-rotation when flight is calculated
      setAutoRotate(false)
      autoRotateRef.current = false

      // Update URL with flight parameters
      navigate(buildRoutePath(departureCode, arrivalCode, departureTime), { replace: true })

    }

    const handleCallsignSearch = async (inputOverride) => {
      const flightId = (inputOverride ?? callsignInput).trim()
      setIsCallsignSearching(true)
      setCallsignError(null)
      try {
        const result = await lookupFlight(flightId)
        if (!result) {
          setCallsignError('Flight not found in the last 14 days')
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

        setDepartureCode(departureAirportObj.iata || summary.orig_icao)
        setArrivalCode(arrivalAirportObj.iata || destIcao)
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
          callsignControlPointsRef.current = null
          callsignArcLengthFractionsRef.current = null
          calculateFlight()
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

        callsignControlPointsRef.current = filteredControlPoints

        // Great circle distance for camera/scale
        const lat1 = departureAirportObj.lat * Math.PI / 180
        const lon1 = departureAirportObj.lon * Math.PI / 180
        const lat2 = arrivalAirportObj.lat * Math.PI / 180
        const lon2 = arrivalAirportObj.lon * Math.PI / 180
        const earthRadius = 6371
        const angularDistance = Math.acos(
          Math.sin(lat1) * Math.sin(lat2) +
          Math.cos(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1)
        )
        const distance = earthRadius * angularDistance

        // Duration from relative offsets
        const durationMs = totalDurationMs
        const durationHours = durationMs / 3_600_000
        const totalFlightMins = Math.round(durationHours * 60)

        // Sample daylight along the route using user-chosen date + offsets
        const numSamples = 2000
        let daylightMs = 0
        const cpVecs = callsignControlPointsRef.current.map(cp => latLonToVector3(cp.lat, cp.lon, 2.01))
        const catmullCurve = new RouteCurve(cpVecs, ROUTE_CURVE_TENSION)

        const lengths = catmullCurve.getLengths(callsignControlPointsRef.current.length - 1)
        const totalLen = lengths[lengths.length - 1]
        const arcLengthFractions = lengths.map(l => l / totalLen)
        callsignArcLengthFractionsRef.current = arcLengthFractions

        // Compute real route distance by summing haversine segments along the CatmullRom curve
        const routeSamples = 500
        let realDistanceKm = 0
        let prevLat = null, prevLon = null
        for (let i = 0; i <= routeSamples; i++) {
          const fraction = i / routeSamples
          const pt = catmullCurve.getPointAt(fraction)
          pt.normalize().multiplyScalar(2.01)
          const sLat = Math.asin(pt.y / 2.01) * 180 / Math.PI
          const sLon = Math.atan2(pt.z, -pt.x) * 180 / Math.PI - 180
          if (prevLat !== null) {
            const dLat = (sLat - prevLat) * Math.PI / 180
            const dLon = (sLon - prevLon) * Math.PI / 180
            const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(prevLat * Math.PI / 180) * Math.cos(sLat * Math.PI / 180) *
              Math.sin(dLon / 2) ** 2
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
            realDistanceKm += 6371 * c
          }
          prevLat = sLat
          prevLon = sLon
        }

        // Samples are evenly spaced along the path, not in time, so each one carries
        // the time the plane spends in it
        const flightPoints = []
        for (let i = 0; i < numSamples; i++) {
          const fraction = (i + 0.5) / numSamples
          const sampleMs = interpolateTimestamp(filteredControlPoints, (i + 1) / numSamples, arcLengthFractions)
            - interpolateTimestamp(filteredControlPoints, i / numSamples, arcLengthFractions)
          const pt = catmullCurve.getPointAt(fraction)
          pt.normalize().multiplyScalar(2.01)
          const lat = Math.asin(pt.y / 2.01) * 180 / Math.PI
          const lon = Math.atan2(pt.z, -pt.x) * 180 / Math.PI - 180
          const timeAtPoint = interpolateTimestamp(filteredControlPoints, fraction, arcLengthFractions)
          flightPoints.push({ lat, lon, time: timeAtPoint, durationMs: sampleMs })
          if (isPointInDaylight(lat, lon, timeAtPoint)) daylightMs += sampleMs
        }

        const daylightTotalMins = Math.min(totalFlightMins, Math.round(daylightMs / 60_000))
        const darknessTotalMins = totalFlightMins - daylightTotalMins

        // Compute moon visibility
        const moonData = computeMoonSummary(flightPoints, departureTime.getTime(), durationMs)

        const results = {
          distance: Math.round(realDistanceKm),
          duration: durationHours.toFixed(1),
          durationHours: Math.floor(totalFlightMins / 60),
          durationMins: totalFlightMins % 60,
          daylightHours: Math.floor(daylightTotalMins / 60),
          daylightMins: daylightTotalMins % 60,
          darknessHours: Math.floor(darknessTotalMins / 60),
          darknessMins: darknessTotalMins % 60,
          moonData
        }

        setPlayedFlight((summary.flight || flightNumber).replace(/\s+/g, ''))
        setFlightResults(results)
        setFollowPlaneMode(true)
        setIsPanelCollapsed(true)
        setShowFlightStats(true)
        setFlightPath({ departure: departureAirportObj, arrival: arrivalAirportObj })

        flightDataRef.current = {
          departure: departureAirportObj,
          arrival: arrivalAirportObj,
          departureTime: departureTime,
          flightDurationMs: durationMs,
          timeToPath: createTimeToPath(filteredControlPoints, arcLengthFractions),
        }

        setAnimationProgress(0)
        animationProgressRef.current = 0

        centerCameraOnFlight(departureAirportObj, arrivalAirportObj, distance)

        const { scaleFactor } = getFlightScale(distance)
        const planeScale = scaleFactor * viewportScaleRef.current
        if (planeIconRef.current) {
          planeIconRef.current.scale.set(planeScale, 1, planeScale)
        }

        setAutoRotate(false)
        autoRotateRef.current = false

        const dt = DateTime.fromJSDate(departureTime, { zone: 'utc' })
        navigate(`/flight/${flightNumber.trim()}/${dt.toFormat('yyyy-MM-dd')}/${dt.toFormat('HHmm')}`, { replace: true })
      } catch {
        setError('Unable to load flight route. Please try again.')
      }
    }

    const getAirportTimezone = (airport) => {
      try {
        const tz = tzlookup(airport.lat, airport.lon)
        return tz
      } catch {
        // Fallback to UTC offset if lookup fails
        const offset = Math.round(airport.lon / 15)
        return `UTC${offset >= 0 ? '+' : ''}${offset}`
      }
    }
    
    const getLocalTimeAtAirport = (utcTime, airport) => {
      const timezone = getAirportTimezone(airport)
      const dt = DateTime.fromJSDate(utcTime, { zone: timezone })
      return dt.toFormat('HH:mm')
    }
    
    // The abbreviation depends on the date (DST), so pass the time being shown
    const getTimezoneAbbreviation = (airport, date) => {
      const timezone = getAirportTimezone(airport)
      const dt = DateTime.fromJSDate(date, { zone: timezone })
      return dt.toFormat('ZZZZ') // Returns abbreviation like "PST", "CET"
    }

    const formatFlightTime = (progress, results) => {
      const totalMins = results.durationHours * 60 + results.durationMins
      const elapsedMins = Math.round(progress * totalMins)
      const hours = Math.floor(elapsedMins / 60)
      const mins = elapsedMins % 60
      return `${hours}h ${mins}m`
    }

    const handleProgressChange = (newProgress) => {
      setAnimationProgress(newProgress)
      animationProgressRef.current = newProgress
    }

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

    const loadMarkdownContent = async (filename, section) => {
      try {
        // If clicking the same section, close it with animation
        if (expandedSection === section) {
          setIsClosing(true)
          setTimeout(() => {
            setExpandedSection(null)
            setIsClosing(false)
          }, 250) // Match animation duration
          return
        }
        
        const response = await fetch(`/content/${filename}`)
        const text = await response.text()
        
        if (section === 'about') {
          setAboutContent(text)
        } else if (section === 'data') {
          setDataContent(text)
        }
        
        setExpandedSection(section)
        setIsLayersOpen(false)
      } catch (error) {
        console.error('Error loading content:', error)
      }
    }

    const getLocalDateAtAirport = (date, airport) => {
      if (!airport) return ''
      const timezone = getAirportTimezone(airport)
      const dt = DateTime.fromJSDate(date, { zone: timezone })
      return dt.toFormat('MMM d').toUpperCase()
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
      
      // Prepare label texture updates (load new icons immediately)
      let newDepTexture = null
      let newArrTexture = null
      let newPlaneTexture = isBWMode ? planeBWTextureRef.current : planeTextureRef.current
      
      const createLabelTexture = (code, type, callback) => {
        const iconSrc = type === 'departure' 
          ? (isBWMode ? '/departure-icon-bw.svg' : '/departure-icon.svg')
          : (isBWMode ? '/arrival-icon-bw.svg' : '/arrival-icon.svg')
        
        createAirportLabelTexture(code, iconSrc, isBWMode).then(callback)
      }
      
      // Start loading new textures
      if (departureLabelRef.current?.userData.code) {
        createLabelTexture(departureLabelRef.current.userData.code, 'departure', (tex) => {
          newDepTexture = tex
        })
      }
      if (arrivalLabelRef.current?.userData.code) {
        createLabelTexture(arrivalLabelRef.current.userData.code, 'arrival', (tex) => {
          newArrTexture = tex
        })
      }
      
      // Store original opacities
      const depOriginalOpacity = departureLabelRef.current?.material.opacity || 1
      const arrOriginalOpacity = arrivalLabelRef.current?.material.opacity || 1
      const planeOriginalOpacity = planeIconRef.current?.material.opacity || 1
      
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

        // Interpolate departure/arrival dots color
        if (flightLineRef.current) {
          const startDotColor = isBWMode ? new THREE.Color(0xe0e0e0) : new THREE.Color(0x1a1a1a)
          const endDotColor = isBWMode ? new THREE.Color(0x1a1a1a) : new THREE.Color(0xe0e0e0)
          const currentDotColor = new THREE.Color().lerpColors(startDotColor, endDotColor, easeT)
          
          flightLineRef.current.traverse((child) => {
            if (child.isMesh && child.geometry.type === 'SphereGeometry') {
              child.material.color.copy(currentDotColor)
            }
          })
        }
        
        // Fade labels and plane: fade out first half, swap at midpoint, fade in second half
        const fadeT = t < 0.5 ? 1 - (t * 2) : (t - 0.5) * 2  // 1->0->1
        
        if (departureLabelRef.current) {
          departureLabelRef.current.material.opacity = depOriginalOpacity * fadeT
        }
        if (arrivalLabelRef.current) {
          arrivalLabelRef.current.material.opacity = arrOriginalOpacity * fadeT
        }
        if (planeIconRef.current) {
          planeIconRef.current.material.opacity = planeOriginalOpacity * fadeT
        }
        setAuroraOpacity(fadeT)
        
        // Swap textures at midpoint
        if (t >= 0.5 && !texturesSwapped) {
          texturesSwapped = true
          auroraOvalRef.current?.setPaper(isBWMode)
          auroraWingsRef.current?.setPaper(isBWMode)
          
          // Swap plane texture
          if (planeIconRef.current && newPlaneTexture) {
            planeIconRef.current.material.map = newPlaneTexture
            planeIconRef.current.material.needsUpdate = true
          }

          // Swap progress tube colors
          if (progressTubeRef.current && flightLineRef.current) {
            const colorArr = isBWMode
              ? flightLineRef.current.userData.fullColorArrayBW
              : flightLineRef.current.userData.fullColorArrayColor
            if (colorArr) {
              progressTubeRef.current.geometry.attributes.color.array.set(colorArr)
              progressTubeRef.current.geometry.attributes.color.needsUpdate = true
            }
          }
          
          // Swap departure label texture
          if (departureLabelRef.current && newDepTexture) {
            if (departureLabelRef.current.material.map) {
              departureLabelRef.current.material.map.dispose()
            }
            departureLabelRef.current.material.map = newDepTexture
            departureLabelRef.current.material.needsUpdate = true
          }
          
          // Swap arrival label texture
          if (arrivalLabelRef.current && newArrTexture) {
            if (arrivalLabelRef.current.material.map) {
              arrivalLabelRef.current.material.map.dispose()
            }
            arrivalLabelRef.current.material.map = newArrTexture
            arrivalLabelRef.current.material.needsUpdate = true
          }
          
          // Toggle ocean mask for BW mode
          if (oceanShaderUniformsRef.current && oceanShaderUniformsRef.current.oceanMask) {
            oceanShaderUniformsRef.current.oceanMask.value = isBWMode ? new THREE.Texture() : oceanMaskTextureRef.current
          }

          // Update transition labels and rings
          transitionLabelsRef.current.forEach(label => {
            const timeText = label.userData.timeText
            const transitionType = label.userData.transitionType
            if (timeText && label.material.map) {
              createTransitionLabelTexture(timeText, transitionType, isBWMode).then(texture => {
                label.material.map.dispose()
                label.material.map = texture
                label.material.needsUpdate = true
              })
            }
            
            // Update ring color
            const ring = label.userData.ring
            if (ring) {
              ring.material.color.setHex(isBWMode ? 0x1a1a1a : 0xffffff)
            }
          })
        }
        
        if (t < 1) {
          requestAnimationFrame(animateTransition)
        } else {
          // Ensure final opacities are restored
          if (departureLabelRef.current) {
            departureLabelRef.current.material.opacity = depOriginalOpacity
          }
          if (arrivalLabelRef.current) {
            arrivalLabelRef.current.material.opacity = arrOriginalOpacity
          }
          if (planeIconRef.current) {
            planeIconRef.current.material.opacity = planeOriginalOpacity
          }
        }
      }
      
      animateTransition()
      
    }, [isBWMode])

    const layerGroups = [
      { name: 'Sky', layers: [
        { id: 'aurora', name: 'Aurora', letter: 'N', isOn: showAurora, onToggle: () => setShowAurora(!showAurora) },
        { id: 'moon', name: 'Moon', letter: 'M', isOn: showMoonPath, onToggle: () => setShowMoonPath(!showMoonPath), isDisabled: !flightResults },
        { id: 'twilight', name: 'Twilight', letter: 'L', isOn: showTwilightLines, onToggle: () => setShowTwilightLines(!showTwilightLines) },
      ] },
      { name: 'Globe', layers: [
        { id: 'sea-ice', name: 'Sea Ice', letter: 'I', isOn: showSeaIce, onToggle: () => setShowSeaIce(!showSeaIce) },
        { id: 'airports', name: 'Airports', letter: 'A', isOn: showAirports, onToggle: () => setShowAirports(!showAirports) },
        { id: 'graticule', name: 'Graticule', letter: 'G', isOn: showGraticule, onToggle: () => setShowGraticule(!showGraticule) },
        { id: 'timezones', name: 'Timezones', letter: 'T', isOn: showTimezones, onToggle: () => setShowTimezones(!showTimezones) },
        { id: 'airspace', name: 'Airspace', letter: 'F', isOn: showFirRegions, onToggle: () => setShowFirRegions(!showFirRegions) },
      ] },
      { name: 'View', layers: [
        { id: 'follow', name: 'Follow Plane', isOn: followPlaneMode, onToggle: () => setFollowPlaneMode(!followPlaneMode), isDisabled: !flightResults },
        { id: 'paper', name: 'Paper Mode', isOn: isBWMode, onToggle: () => setIsBWMode(!isBWMode) },
      ] },
    ]

    return (
      <div className={`app ${isLoading ? 'loading' : 'loaded'} ${isBWMode ? 'bw-mode' : ''} ${flightResults ? 'has-flight' : ''} ${showFlightStats ? 'stats-visible' : ''} ${isPlaying ? 'playing' : ''} ${showMobileMenu ? 'menu-open' : ''} ${isMobileMenuClosing ? 'menu-closing' : ''}`}>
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
                setExpandedSection(null)  // ← add this
                setTimeout(() => {
                  setShowMobileMenu(false)
                  setTimeout(() => {
                    setIsMobileMenuClosing(false)
                    setIsMobileMenuAnimating(false)
                  }, 300)
                }, 50)
              }
            }}
            aria-label="Menu"
          >
            <span className="hamburger-line"></span>
            <span className="hamburger-line"></span>
          </button>
        )}

        {/* Dark overlay behind mobile menu */}
        {showMobileMenu && (
          <div className={`mobile-menu-overlay-bg ${isMobileMenuClosing ? 'closing' : 'open'} ${isBWMode ? 'bw' : ''}`} />       
        )}
        
        {/* Mobile menu - sits behind canvas */}
        {showMobileMenu && (
          <div className="mobile-menu-offcanvas">
            <div className={`mobile-menu-content-wrap ${isMobileMenuClosing ? '' : 'visible'}`}>

              {aboutContent && (
                <div className="mobile-menu-about">
                  <ReactMarkdown components={{ a: ({node: _node, ...props}) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>
                    {aboutContent.replace('{version}', packageJson.version)}
                  </ReactMarkdown>
                </div>
              )}
              
              <button 
                className="mobile-menu-link"
                onClick={() => loadMarkdownContent('data.md', 'data')}
              >
                Data
                <svg className={`nav-chevron ${expandedSection === 'data' ? 'open' : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>
              
              {expandedSection === 'data' && dataContent && (
                <div className="mobile-menu-accordion">
                  <ReactMarkdown components={{ a: ({node: _node, ...props}) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>{dataContent}</ReactMarkdown>
                </div>
              )}

              <LayerList groups={layerGroups} />
              
              </div>
              <div className="mobile-menu-bottom">

              <div className="mobile-menu-footer">
                <img 
                  src={isBWMode ? "/github-icon-bw.svg" : "/github-icon.svg"}
                  alt="GitHub"
                  className="github-icon"
                />
                <a href="https://github.com/StudioFolder/lightpath" target="_blank" rel="noopener noreferrer">
                  {packageJson.version}
                </a>
                <span className="separator">·</span>
                <span>Made by</span>
                <a href="https://studiofolder.it" target="_blank" rel="noopener noreferrer">Studio Folder</a>
                <span className="separator">·</span>
                <a href="mailto:lightpath@studiofolder.it">Get in touch</a>
              </div>
            </div>
          </div>
        )}

        <div className="nav-accordion">

          <button 
            className="nav-link"
            onClick={() => loadMarkdownContent('about.md', 'about')}
          >
            About
            <svg className={`nav-chevron ${expandedSection === 'about' ? 'open' : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>

          {expandedSection === 'about' && aboutContent && (
            <div className={`accordion-content ${isClosing ? 'closing' : ''}`}>
              <ReactMarkdown components={{ a: ({node: _node, ...props}) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>
                {aboutContent.replace('{version}', packageJson.version)}
              </ReactMarkdown>
            </div>
          )}
                    
          <button 
            className="nav-link"
            onClick={() => loadMarkdownContent('data.md', 'data')}
          >
            Data
            <svg className={`nav-chevron ${expandedSection === 'data' ? 'open' : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
            
          {expandedSection === 'data' && dataContent && (
            <div className={`accordion-content ${isClosing ? 'closing' : ''}`}>
              <ReactMarkdown components={{ a: ({node: _node, ...props}) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>{dataContent}</ReactMarkdown>
            </div>
          )}

        </div>

        <div className="footer-info">
          <img 
            src={isBWMode ? "/github-icon-bw.svg" : "/github-icon.svg"}
            alt="GitHub"
            className="github-icon"
          />
          <a href="https://github.com/StudioFolder/lightpath" target="_blank" rel="noopener noreferrer">
            {packageJson.version}
          </a>
          <span className="separator">·</span>
          <span>Made by</span>
          <a href="https://studiofolder.it" target="_blank" rel="noopener noreferrer">Studio Folder</a>
          <span className="separator">·</span>
          <a href="mailto:lightpath@studiofolder.it">Get in touch</a>
        </div>

        {showAurora && auroraNote?.flightResults === flightResults && auroraNote.isOpening === isOpening && (
          <div className="aurora-note">{auroraNote.label}</div>
        )}

        <LayersPanel
          isOpen={isLayersOpen}
          onOpenChange={(isOpen) => {
            setIsLayersOpen(isOpen)
            if (isOpen) setExpandedSection(null)  // About and Data need the same space
          }}
          groups={layerGroups}
        />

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
          setIsPanelCollapsed={setIsPanelCollapsed}
          setIsPanelFading={setIsPanelFading}
          setShowFlightStats={setShowFlightStats}
          setIsHamburgerOpen={setIsHamburgerOpen}
          setIsMobileMenuClosing={setIsMobileMenuClosing}
          setExpandedSection={setExpandedSection}
          setShowMobileMenu={setShowMobileMenu}
          setIsMobileMenuAnimating={setIsMobileMenuAnimating}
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
          getAirportTimezone={getAirportTimezone}
        />

        <ShareButton
          rendererRef={rendererRef}
          sceneRef={sceneRef}
          progressTubeRef={progressTubeRef}
          transitionLabelsRef={transitionLabelsRef}
          flightLineRef={flightLineRef}
          departureAirport={departureAirport}
          arrivalAirport={arrivalAirport}
          departureCode={departureCode}
          arrivalCode={arrivalCode}
          departureTime={departureTime}
          flightResults={flightResults}
          isPanelCollapsed={isPanelCollapsed}
          isBWMode={isBWMode}
          isPlaying={isPlaying}
          isMobile={isMobile}
          getLocalTimeAtAirport={getLocalTimeAtAirport}
          getLocalDateAtAirport={getLocalDateAtAirport}
          getTimezoneAbbreviation={getTimezoneAbbreviation}
          getAirportTimezone={getAirportTimezone}
        />

        <canvas ref={canvasRef} />   

        {/* What the opening flight is; the animation loop fills it in */}
        <p ref={openingNoteRef} className={`opening-note ${isOpening ? 'visible' : ''}`} aria-hidden="true"><span></span><span></span></p>
    
        <AnimationControls
            flightPath={flightPath}
            flightResults={flightResults}
            flightData={flightDataRef.current}
            animationProgress={animationProgress}
            isPlaying={isPlaying}
            showFlightStats={showFlightStats}
            departureCode={departureCode}
            arrivalCode={arrivalCode}
            callsignDisplay={playedFlight}
            isBWMode={isBWMode}
            onProgressChange={handleProgressChange}
            setIsPlaying={setIsPlaying}
            setIsPanelCollapsed={setIsPanelCollapsed}
            setShowFlightStats={setShowFlightStats}
            getTimezoneAbbreviation={getTimezoneAbbreviation}
            getLocalTimeAtAirport={getLocalTimeAtAirport}
            getLocalDateAtAirport={getLocalDateAtAirport}
            formatFlightTime={formatFlightTime}
          />

        <div
          ref={tooltipRef}
          style={{
            display: 'none',
            position: 'fixed',
            pointerEvents: 'none',
            zIndex: 1000,
            background: isBWMode ? BG_COLOR_BW : BG_COLOR_DARK,
            color: isBWMode ? '#1a1a1a' : '#ffffff',
            padding: '6px 12px',
            borderRadius: '6px',
            fontSize: '12px',
            fontFamily: 'inherit',
            whiteSpace: 'nowrap',
            letterSpacing: '0.02em'
          }}
        />

        <Analytics />
      </div>
    )
}

export default App