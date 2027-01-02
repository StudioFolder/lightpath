# Files with their own licence

Lightpath is licensed under CC BY-NC 4.0 (see `LICENSE`), except for the files below. The non-commercial limit does not apply to them.

## Aurora tables

`public/aurora-tables.json` and the script that builds it, `scripts/build-aurora-tables.py`, are licensed under the [GNU Lesser General Public License, version 3](LGPL-3.0.txt), which builds on the [GNU General Public License, version 3](GPL-3.0.txt).

- **Strength of the aurora:** computed from the OVATION Prime coefficients in [OvationPyme](https://github.com/lkilcommons/OvationPyme) by Liam Kilcommons, LGPL-3.0. The model is by Newell et al. ([2009](https://doi.org/10.1029/2009JA014326)), packaged as [ovation-prime](https://sourceforge.net/projects/ovation-prime/) by Redmon, Machol and Case. Changes by Studio Folder, December 2026: put on a grid of magnetic latitude, local time, season and Kp level; smoothed; widened above Kp 5. Everything needed to rebuild it is in the script.
- **How often each Kp level occurs:** summarised by month from the [Kp record of GFZ Potsdam](https://kp.gfz.de/en/), CC BY 4.0. Matzka et al. ([2021](https://doi.org/10.1029/2020SW002641)).
- **Magnetic coordinates:** computed with [aacgmv2](https://github.com/aburrell/aacgmv2).

## Major airports

`public/major-airports.json` is licensed under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL). It is built by `scripts/build-major-airports.js`.

- **Departures of each airport in 2026:** counted from the flights in [aircraft-flight-schedules](https://github.com/MrAirspace/aircraft-flight-schedules) by MrAirspace, ODbL 1.0, which builds on the positions of [ADSBlol](https://github.com/adsblol). Changes by Studio Folder, January 2027: departures with an airline's flight number in January–March and July–September, averaged for each airport; only those with 30 or more a day; only their codes, the busiest first.

## Average winds

`src/utils/windTable.js` is built by `scripts/build-winds.py` from this source. Changes by Studio Folder, January 2027: the average wind at 200 hPa in January and in July, averaged over 5 by 5 degrees and rounded to 5 km/h.

- **ERA-Interim:** European Centre for Medium-Range Weather Forecasts (ECMWF), CC BY 4.0. Dee et al. ([2011](https://doi.org/10.1002/qj.828)). Taken from the example files of [xarray](https://github.com/pydata/xarray-data).

## Glaciers and ice shelves

`public/land-ice.webp` is built by `scripts/build-land-ice.py` from these sources. Changes by Studio Folder, December 2026: joined, and drawn on one grid.

- **Antarctica, with its ice shelves:** [SCAR Antarctic Digital Database 7.11](https://doi.org/10.5285/981b1444-c57e-40f1-b6e9-884b44cad00e), medium resolution polygons, 2025, British Antarctic Survey, CC BY 4.0.
- **Greenland ice sheet, August 2022:** [PROMICE-2022 ice mask](https://doi.org/10.22008/FK2/O8CLRE), Luetzenburg et al., CC BY 4.0.
- **All other glaciers:** [Natural Earth](https://www.naturalearthdata.com/), public domain.
