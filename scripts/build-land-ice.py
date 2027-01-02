"""Builds public/land-ice.webp: glaciers, ice sheets and ice shelves in white, on the same grid as the globe's other maps (8192 x 4096).

Sources:
- Antarctica, with its ice shelves: SCAR Antarctic Digital Database 7.11, medium resolution polygons, CC BY 4.0. https://doi.org/10.5285/981b1444-c57e-40f1-b6e9-884b44cad00e
- Greenland ice sheet, August 2022, nunataks cut out: PROMICE-2022 ice mask (file 06), CC BY 4.0. https://doi.org/10.22008/FK2/O8CLRE
- All other glaciers: Natural Earth 1:10m glaciated areas, public domain. https://www.naturalearthdata.com

Needs: pip install numpy pillow shapely pyproj
Usage: python3 scripts/build-land-ice.py <add.gpkg> <promice.gpkg> <ne_10m_glaciated_areas.geojson> public/land-ice.webp
"""
import json, sqlite3, struct, sys
import numpy as np
import shapely
from PIL import Image, ImageDraw
from pyproj import Geod, Transformer

Image.MAX_IMAGE_PIXELS = None
antarctica_file, greenland_file, glaciers_file, out_file = sys.argv[1:5]
WIDTH, HEIGHT, FINE = 8192, 4096, 3        # each pixel is the average of FINE x FINE points


def polygons(path):
    """All the polygons of a GeoPackage, whatever their attributes."""
    db = sqlite3.connect(f'file:{path}?mode=ro', uri=True)
    table, column = db.execute('select table_name, column_name from gpkg_geometry_columns').fetchone()
    for (blob,) in db.execute(f'select "{column}" from "{table}"'):
        envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[blob[3] >> 1 & 7]
        yield from shapely.get_parts(shapely.from_wkb(blob[8 + envelope:]))


def draw(shapes, to_pixels, size):
    """Shapes painted in white, with their holes. Biggest first, so that an island in a hole stays."""
    image = Image.new('L', size)
    pen = ImageDraw.Draw(image)
    for shape in sorted(shapes, key=lambda s: -s.area):
        pen.polygon(to_pixels(np.asarray(shape.exterior.coords)), fill=255)
        for hole in shape.interiors:
            pen.polygon(to_pixels(np.asarray(hole.coords)), fill=0)
    return np.asarray(image)


def from_polar(shapes, crs, bounds, resolution):
    """Shapes drawn on a polar map, then read at the points of the globe's grid."""
    left, bottom, right, top = bounds
    to_pixels = lambda c: [tuple(p) for p in np.column_stack([(c[:, 0] - left) / resolution, (top - c[:, 1]) / resolution]).tolist()]
    polar = draw(shapes, to_pixels, (int((right - left) / resolution), int((top - bottom) / resolution)))
    transformer = Transformer.from_crs(4326, crs, always_xy=True)

    def read(lon, lat):
        x, y = transformer.transform(lon, lat)
        i, j = ((top - y) / resolution).astype(int), ((x - left) / resolution).astype(int)
        inside = (i >= 0) & (j >= 0) & (i < polar.shape[0]) & (j < polar.shape[1])
        return np.where(inside, polar[np.clip(i, 0, polar.shape[0] - 1), np.clip(j, 0, polar.shape[1] - 1)], 0)
    return read


fine_lon = (np.arange(WIDTH * FINE) + 0.5) / (WIDTH * FINE) * 360 - 180
average = lambda rows: rows.reshape(-1, FINE, WIDTH, FINE).mean((1, 3))


def on_globe(read, north, south):
    """Fills the rows of the globe's grid between two latitudes, a few at a time."""
    grid = np.zeros((HEIGHT, WIDTH))
    first, last = int((90 - north) / 180 * HEIGHT), int(np.ceil((90 - south) / 180 * HEIGHT))
    for row in range(first, last, 32):
        rows = np.arange(row, min(row + 32, last))
        lat = 90 - ((rows[:, None] * FINE + np.arange(FINE) + 0.5) / (HEIGHT * FINE) * 180).reshape(-1)
        lon, lat = np.meshgrid(fine_lon, lat)
        grid[rows] = average(read(lon, lat))
    return grid


antarctica = on_globe(from_polar(list(polygons(antarctica_file)), 3031, (-3.4e6, -3.4e6, 3.4e6, 3.4e6), 500), -60, -90)
greenland = on_globe(from_polar(list(polygons(greenland_file)), 3413, (-0.9e6, -3.5e6, 1.0e6, -0.5e6), 400), 84, 58)

# The two ice sheets come from the better sources above, so only the other glaciers are taken from here
geod, others, dropped = Geod(ellps='WGS84'), [], []
for feature in json.load(open(glaciers_file))['features']:
    for shape in shapely.get_parts(shapely.geometry.shape(feature['geometry'])):
        lon, lat = shape.representative_point().coords[0]
        km2 = abs(geod.geometry_area_perimeter(shape)[0]) / 1e6
        is_sheet = lat < -60 or (km2 > 2e5 and -75 < lon < -10)
        (dropped if is_sheet else others).append((shape, km2))
print('other glaciers:', len(others), 'million km2:', round(sum(a for _, a in others) / 1e6, 3), '| left out: north of 60 S', [round(a) for s, a in dropped if s.representative_point().y > -60])
to_pixels = lambda c: [tuple(p) for p in np.column_stack([(c[:, 0] + 180) / 360 * WIDTH * FINE, (90 - c[:, 1]) / 180 * HEIGHT * FINE]).tolist()]
glaciers = average(draw([s for s, _ in others], to_pixels, (WIDTH * FINE, HEIGHT * FINE)))

ice = np.maximum(np.maximum(antarctica, greenland), glaciers)

row_area = np.cos(np.radians(90 - (np.arange(HEIGHT) + 0.5) / HEIGHT * 180)) * (40030 / WIDTH) * (20015 / HEIGHT)
area = lambda grid: round(float((grid / 255 * row_area[:, None]).sum()) / 1e6, 3)
print('million km2: Antarctica', area(antarctica), 'Greenland ice sheet', area(greenland), 'all ice', area(ice))
Image.fromarray(ice.round().astype('uint8')).save(out_file, 'WEBP', lossless=True, quality=100, method=6)
