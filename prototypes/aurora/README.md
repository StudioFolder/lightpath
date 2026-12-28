# Aurora study 2

Standalone study for the aurora layer, on Lightpath's own globe and camera. The calculations (`src/utils/auroraUtils.js`) and the oval (`src/utils/auroraOval.js`) are already in the app, and the prototype uses the same files: change them once and both follow. This folder holds what is still being worked on: the lines of equal chance, the strokes along the flight and the strip.

    node prototypes/aurora/build.js     # writes archive/aurora-prototype-2.html (not in git)
    node tests/aurora-test.mjs          # checks the calculations against the reference libraries

`public/aurora-tables.json` is made by `scripts/build-aurora-tables.py`.

## Before merging

- Check the licence of the strength table. It is computed from the OVATION Prime coefficients in [OvationPyme](https://github.com/lkilcommons/OvationPyme), which is LGPL-3.0.
- Credit the Kp record in the Data page: GFZ Potsdam, CC BY 4.0.
- Still to add: moonlight, and the NOAA forecasts for flights in the next few days.
