# Eclipse study 2: totality on the path

Standalone study of how a flight's path tells of a solar eclipse once the shadow has gone, on Lightpath's own globe, camera and flights. The engine (`src/utils/eclipseUtils.js`) and the shadow (`src/utils/eclipseLayer.js`) are the app's. What is being decided is in `eclipsePath.js`; once chosen, it goes into `src/utils`, and `darkenLine` into `createLine` of `flightScene.js`.

    node prototypes/eclipse/build.js     # writes archive/eclipse-prototype-2-totality.html (not in git)

- The line gets darker as the sun is covered, as the eye would see it (the cube root of the light left), and is black with a pale edge in totality. In Paper Mode it has a black core that widens instead.
- Two hoops, as at sunset and sunrise, stand where totality starts and ends.
- The partial phase is told in one of three ways: a row of suns on the sun's side of the plane, the shadow kept along the path, or the line alone.

Flights on 2 August 2027: CMN–TUN 07:45Z follows the path of totality, MAD–CMN 07:50Z crosses it. LIS–TUN 07:45Z and CMN–JED 07:30Z see only a partial eclipse.
