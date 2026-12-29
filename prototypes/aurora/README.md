# Aurora study 2

Standalone study for the aurora layer, on Lightpath's own globe and camera. The calculations (`src/utils/auroraUtils.js`), the oval (`src/utils/auroraOval.js`) and the strokes along the path (`src/utils/auroraWings.js`) are already in the app, and the prototype uses the same files: change them once and both follow. This folder holds what is still being worked on: the lines of equal chance, the percentages and the strip.

    node prototypes/aurora/build.js     # writes archive/aurora-prototype-2.html (not in git)
    node tests/aurora-test.mjs          # checks the calculations against the reference libraries

`public/aurora-tables.json` is made by `scripts/build-aurora-tables.py`.

## Still to do

- Moonlight. The first part has been live since v1.0.8.
