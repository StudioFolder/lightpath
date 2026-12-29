"""Builds public/moon.webp: the side of the moon that faces us, seen from here, 256 pixels wide.

Red is how bright the ground is. Green and blue are how it leans, to the right and up, worked out
from the heights measured by the laser altimeter (LOLA) of NASA's Lunar Reconnaissance Orbiter.

Both maps are from NASA's CGI Moon Kit (https://svs.gsfc.nasa.gov/4720), by Ernie Wright, NASA's
Scientific Visualization Studio. Download them into a folder of their own first:
  https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/ldem_16_uint.tif   (heights, 33 MB)
  https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/lroc_color_2k.jpg  (brightness, 0.5 MB)

Run with: python3 scripts/build-moon.py <folder>      (needs numpy and Pillow)
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 256
EXAGGERATION = 3.0      # of the heights, so that the mountains show at this size
RADIUS = 1_737_400.0    # metres

folder = Path(sys.argv[1])
Image.MAX_IMAGE_PIXELS = None


def shrunk(values, height):
    """The whole map with this many rows, each value the average of the ground it covers."""
    return np.asarray(Image.fromarray(values.astype(np.float32)).resize((height * 2, height), Image.Resampling.BOX))


def read(values, east, north):
    """The map at these places, in degrees. It starts at 180° west and at the north pole."""
    rows, columns = values.shape
    x, y = (east + 180) / 360 * columns - 0.5, np.clip((90 - north) / 180 * rows - 0.5, 0, rows - 1.001)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    at = lambda row, column: values[row, column % columns]
    return (at(y0, x0) * (1 - fx) + at(y0, x0 + 1) * fx) * (1 - fy) + (at(y0 + 1, x0) * (1 - fx) + at(y0 + 1, x0 + 1) * fx) * fy


heights = shrunk(np.asarray(Image.open(folder / 'ldem_16_uint.tif')).astype(np.float32) * 0.5, 720)      # half metres; now four values to a degree
brightness = shrunk(np.asarray(Image.open(folder / 'lroc_color_2k.jpg').convert('L')), 512)

# Every pixel of the disc as a place on the moon, in the middle of four smaller ones
fine = SIZE * 2
x, y = np.meshgrid((np.arange(fine) + 0.5) / fine * 2 - 1, 1 - (np.arange(fine) + 0.5) / fine * 2)
far = np.hypot(x, y)
inside = np.minimum(1, 0.996 / np.maximum(far, 1e-6))      # past the edge, the colours of the edge
x, y = x * inside, y * inside
z = np.sqrt(1 - x * x - y * y)
north, east = np.degrees(np.arcsin(y)), np.degrees(np.arctan2(x, z))

step = 0.3      # degrees
metres = np.radians(2 * step) * RADIUS
wide = np.maximum(np.cos(np.radians(north)), 0.05)
to_east = EXAGGERATION * (read(heights, east + step / wide, north) - read(heights, east - step / wide, north)) / metres
to_north = EXAGGERATION * (read(heights, east, north + step) - read(heights, east, north - step)) / metres

lon, lat = np.radians(east), np.radians(north)
normal = np.stack([x, y, z])
normal = normal - to_east * np.stack([np.cos(lon), np.zeros_like(lon), -np.sin(lon)]) \
                - to_north * np.stack([-np.sin(lat) * np.sin(lon), np.cos(lat), -np.sin(lat) * np.cos(lon)])
normal /= np.linalg.norm(normal, axis=0)

light = read(brightness, east, north) / 255
light = np.clip((light - 0.08) / (np.percentile(light, 99.5) - 0.08), 0, 1)

picture = np.stack([light, normal[0] * 0.5 + 0.5, normal[1] * 0.5 + 0.5], axis=-1)
picture = picture.reshape(SIZE, 2, SIZE, 2, 3).mean(axis=(1, 3))
target = Path(__file__).parent.parent / 'public' / 'moon.webp'
Image.fromarray(np.round(picture * 255).astype(np.uint8)).save(target, lossless=True, quality=100, method=6)
print(f'{target.name}: {target.stat().st_size / 1024:.0f} KB')
