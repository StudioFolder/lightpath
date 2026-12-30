"""Builds the sea ice of an average year: how much of the sea is covered by ice, every 5 days, at both poles.

Source: NOAA/NSIDC Climate Data Record of Passive Microwave Sea Ice Concentration, version 6 (G02202),
https://noaadata.apps.nsidc.org/NOAA/G02202_V6/, daily, 25 km. About 1.6 GB for ten years, downloaded once.

For each date it takes every value of the ten years within 5 days of it, puts them in order and keeps the one near
the middle that gives the map the average extent of those years. So the edge, at 15% as usual for sea ice, is where
there was ice in about half of the years, and the extent is right. Averaging the values would push the edge outwards.

The satellites often mistake land for ice in the cells that touch it: Denmark would have ice from January to May every
year. Those cells read 55 to 80%, always the same, with open water further out. So ice at the coast counts only if there
is ice offshore nearby, or if it covers 90% or more, as when a bay or an estuary freezes before the sea.

Needs: pip install numpy h5py scipy pillow
Usage: python3 scripts/build-sea-ice.py <download folder> public/ocean-mask.webp public/sea-ice [first year] [last year]

Writes 01.bin to 73.bin, one for each date (3 January, 8 January...): the map of the Arctic, then that of Antarctica,
1 byte per cell from 0 to 100%, compressed with gzip. src/utils/ice.js reads them and knows their size and place.
"""
import datetime as dt, gzip, os, sys, urllib.request
import h5py
import numpy as np
from PIL import Image
from scipy import ndimage

cache, ocean_file, out = sys.argv[1:4]
first, last = (int(y) for y in (sys.argv[4:6] or (2016, 2025)))
SOURCE = 'https://noaadata.apps.nsidc.org/NOAA/G02202_V6'
HEMISPHERES = {'north': 'psn25', 'south': 'pss25'}
STEP, WINDOW = 5, 5                    # days between maps, and days on each side that count for a map
CENTRES = np.arange(2, 365, STEP)      # 3 January, 8 January, ...
EDGE = 15                              # % of the sea covered: below it, the sea counts as open
FILL = 3                               # how many cells the ice can reach past the coast of the maps, to meet the finer coast of the globe
SEA = (50, 100)                        # in the file's own mask: ocean, and the circle at the North Pole that the satellites can't see, filled in by the NSIDC

os.makedirs(cache, exist_ok=True)
os.makedirs(out, exist_ok=True)


def yearly_file(hemisphere, year):
    name = f'sic_{HEMISPHERES[hemisphere]}_{year}0101-{year}1231_v06r00.nc'
    path = os.path.join(cache, name)
    if not os.path.exists(path):
        print('downloading', name, flush=True)
        with urllib.request.urlopen(f'{SOURCE}/{hemisphere}/aggregate/{name}', timeout=300) as response, open(path + '.part', 'wb') as f:
            while block := response.read(1 << 20):
                f.write(block)
        os.replace(path + '.part', path)
    return path


def cell_areas(lat):
    """Real area of each 25 km cell in millions of km2: the projection is true to size only at 70 degrees."""
    e, s, p = 0.081816153, np.radians(70), np.radians(np.abs(lat))
    t = lambda a: np.tan(np.pi / 4 - a / 2) / ((1 - e * np.sin(a)) / (1 + e * np.sin(a))) ** (e / 2)
    m = lambda a: np.cos(a) / np.sqrt(1 - (e * np.sin(a)) ** 2)
    return 625 / ((m(s) * t(p)) / (t(s) * m(p))) ** 2 / 1e6


def without_false_coast(ice, sea):
    """See above. Offshore is more than two cells from land; nearby is within four cells, or as near as there is any."""
    offshore = sea & (ndimage.distance_transform_edt(sea) > 2)
    y, x = np.mgrid[-4:5, -4:5]
    there = np.where(offshore, ice, 0)
    nearest = ndimage.distance_transform_edt(~offshore, return_indices=True)[1]
    nearby = np.maximum(ndimage.maximum_filter(there, footprint=np.hypot(x, y) <= 4), there[tuple(nearest)])
    return np.where((nearby < EDGE) & (ice < 90), 0, ice)


def fine_sea():
    """Latitude and longitude of every point of the globe's ocean mask that is sea, lakes left out."""
    Image.MAX_IMAGE_PIXELS = None
    water = np.asarray(Image.open(ocean_file).convert('L')) > 127
    labels, count = ndimage.label(water)
    row, column = np.nonzero(np.isin(labels, 1 + np.flatnonzero(ndimage.sum(water, labels, np.arange(1, count + 1)) > 10_000)))
    return np.radians(90 - (row + 0.5) / water.shape[0] * 180), np.radians((column + 0.5) / water.shape[1] * 360 - 180)


def cells_with_sea(hemisphere, left, top, shape):
    """The cells of a map that hold some sea on the globe."""
    sign, turn = (1, np.pi / 4) if hemisphere == 'north' else (-1, 0)
    lat, lon = (a[SEA_POINTS[0] * sign > 0.4] for a in SEA_POINTS)
    e, s7 = 0.081816153, np.sin(np.radians(70))
    t = lambda sine: np.sqrt((1 - sine) / (1 + sine)) * ((1 + e * sine) / (1 - e * sine)) ** (e / 2)
    distance = 6378273 * np.cos(np.radians(70)) / np.sqrt(1 - (e * s7) ** 2) * t(np.abs(np.sin(lat))) / t(s7)
    x, y = distance * np.sin(lon + turn), -sign * distance * np.cos(lon + turn)
    i, j = ((top - y) // 25000).astype(int), ((x - left) // 25000).astype(int)
    inside = (i >= 0) & (j >= 0) & (i < shape[0]) & (j < shape[1])
    cells = np.zeros(shape, bool)
    cells[i[inside], j[inside]] = True
    return cells


SEA_POINTS = fine_sea()
both = []
for hemisphere in HEMISPHERES:
    days, sea = {}, None
    for year in range(first, last + 1):
        with h5py.File(yearly_file(hemisphere, year)) as f:
            values, times = f['cdr_seaice_conc'][:], f['time'][:]
            is_ocean = np.isin(f['cdr_supplementary/surface_type_mask'][:], SEA).all(0)
            sea = is_ocean if sea is None else sea & is_ocean
            lat, x, y = f['cdr_supplementary/latitude'][:], f['x'][:], f['y'][:]
        for value, time in zip(values, times):
            date = dt.date(1970, 1, 1) + dt.timedelta(days=int(time))
            if (value[is_ocean] > 100).mean() > 0.01:
                continue               # a day the satellites missed
            day = min((date - dt.date(year, 1, 1)).days - (date.month > 2 and year % 4 == 0), 364)      # 29 February goes with 1 March
            days.setdefault(day, []).append(value)
    counts = [len(days.get(d, [])) for d in range(365)]
    print(hemisphere, 'days', sum(counts), 'per date', min(counts), 'to', max(counts))

    area = cell_areas(lat)
    yearly = np.array([np.mean([(((v >= EDGE) & (v <= 100) & sea) * area).sum() for v in days[d]]) for d in range(365)])      # the average extent, the usual way
    nearest = ndimage.distance_transform_edt(~sea, return_indices=True)
    reach = sea | ((nearest[0] <= FILL) & cells_with_sea(hemisphere, x[0] - 12500, y[0] + 12500, sea.shape))
    maps, shares = [], []
    for centre in CENTRES:
        near = [d % 365 for d in range(centre - WINDOW, centre + WINDOW + 1)]
        pool = np.sort(np.concatenate([np.where(np.array(days[d]) > 100, 0, days[d]) for d in near]), axis=0)      # driest value of each cell first
        target = yearly[near].mean()
        extent_at = lambda k: ((pool[k] >= EDGE) * sea * area).sum()
        rank = min(range(len(pool) // 4, len(pool) * 3 // 4), key=lambda k: abs(extent_at(k) - target))
        shares.append(1 - rank / len(pool))
        typical = without_false_coast(np.where(sea & (pool[rank] >= 1), pool[rank], 0), sea)
        maps.append(np.where(reach, typical[tuple(nearest[1])], 0).astype('uint8'))
    maps = np.array(maps)

    # How far the extent is from the average one, on every day of the year, with the maps in between blended
    drawn = []
    for d in range(365):
        k = (d - CENTRES[0]) / STEP
        a, b, t = int(np.floor(k)) % len(maps), (int(np.floor(k)) + 1) % len(maps), k - np.floor(k)
        drawn.append((((maps[a] * (1 - t) + maps[b] * t) >= EDGE) * sea * area).sum())
    gap = np.array(drawn) - yearly
    print(hemisphere, 'extent, million km2: average', yearly.min().round(2), 'to', yearly.max().round(2),
          '| drawn', min(drawn).round(2), 'to', max(drawn).round(2), '| difference: typical', np.abs(gap).mean().round(3), 'largest', np.abs(gap).max().round(3), 'on day', int(np.abs(gap).argmax()) + 1)

    print(hemisphere, 'share of the years with ice at the edge:', round(min(shares), 2), 'to', round(max(shares), 2))

    print(hemisphere, 'left', x[0] - 12500, 'top', y[0] + 12500, 'height, width', maps.shape[1:])
    both.append(maps)

sizes = []
for k, (north, south) in enumerate(zip(*both)):
    data = gzip.compress(north.tobytes() + south.tobytes(), 9, mtime=0)
    sizes.append(len(data))
    with open(os.path.join(out, f'{k + 1:02}.bin'), 'wb') as f:
        f.write(data)
print(len(sizes), 'files, kB:', round(min(sizes) / 1e3), 'to', round(max(sizes) / 1e3), 'total', round(sum(sizes) / 1e3))
