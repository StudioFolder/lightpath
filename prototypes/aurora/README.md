# Aurora study 2

Standalone study for the aurora layer, on Lightpath's own globe and camera. The calculations are already in their final place, `src/utils/auroraUtils.js`; this folder holds only the drawing, which moves into the app once it is settled.

    node prototypes/aurora/build.js     # writes archive/aurora-prototype-2.html (not in git)
    node tests/aurora-test.mjs          # checks the calculations against the reference libraries

`public/aurora-tables.json` is made by `scripts/build-aurora-tables.py`.

## Before merging

- Check the licence of the strength table. It is computed from the OVATION Prime coefficients in [OvationPyme](https://github.com/lkilcommons/OvationPyme), which is LGPL-3.0.
- Credit the Kp record in the Data page: GFZ Potsdam, CC BY 4.0.
- Still to add: moonlight, and the NOAA forecasts for flights in the next few days.
