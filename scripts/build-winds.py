"""Builds src/utils/windTable.js: the average wind at cruising height, in January and in July.

Source: ERA-Interim, the European Centre for Medium-Range Weather Forecasts' record of past weather, CC BY 4.0.
This takes its averages at 200 hPa, about 12 km up, from the example file of the xarray project (17 MB):
  https://github.com/pydata/xarray-data/raw/master/eraint_uvz.nc

The winds change between the two months and back, so src/utils/flightTime.js works out the rest of the year.
Each value is the average of 5 x 5 degrees, in steps of 5 km/h, written as one character: from 180 degrees west
along each line, and one line every 5 degrees from the north pole.

Run with: python3 scripts/build-winds.py <eraint_uvz.nc>      (needs numpy and netCDF4)
"""
import sys
from pathlib import Path

import numpy as np
from netCDF4 import Dataset

GRID, STEP, ZERO = 5, 5, 60      # degrees, km/h, and the character that stands for no wind

source = Dataset(sys.argv[1])
source.set_auto_mask(False)
lat, lon = np.array(source['latitude'][:]), np.array(source['longitude'][:])
level = list(source['level'][:]).index(200)
assert list(source['month'][:]) == [1, 7]


def table(values):
    """The averages around each place, as lines of text."""
    lines = []
    for north in range(90, -91, -GRID):
        rows = values[np.abs(lat - north) <= GRID / 2]
        line = [rows[:, np.abs((lon - east + 180) % 360 - 180) <= GRID / 2].mean() * 3.6 for east in range(-180, 180, GRID)]
        lines.append(''.join(chr(ZERO + round(value / STEP)) for value in line))
    return lines


text = '// Made by scripts/build-winds.py from ERA-Interim (ECMWF, CC BY 4.0). Read by flightTime.js.\n'
text += f'export const GRID = {GRID}, STEP = {STEP}, ZERO = {ZERO}\n'
for month, name in enumerate(('JANUARY', 'JULY')):
    text += f'export const {name} = {{\n'
    for key, wind in (('east', 'u'), ('north', 'v')):      # where it blows to
        lines = table(source[wind][month, level].astype(float))
        text += f'  {key}: [\n' + ''.join("    '" + line.replace('\\', '\\\\') + "',\n" for line in lines) + '  ],\n'
    text += '}\n'

target = Path(__file__).parent.parent / 'src' / 'utils' / 'windTable.js'
target.write_text(text)
print(f'{target.name}: {target.stat().st_size / 1024:.0f} KB')
