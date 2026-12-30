"""Builds the globe's height maps: public/earth-relief.avif (16384 x 8192) and public/earth-relief-mobile.avif (8192 x 4096),
with a JPEG of each for browsers that can't read AVIF.

A pixel holds the square root of the height, from the sea (black) to 8,000 m (white), so that low ground has the finest
steps: 2 m by the sea, 7 m at 100 m, 22 m at 1,000 m, 44 m at 4,000 m. src/utils/relief.js reads it back.
Seas, and land below sea level, are 0. Greenland and Antarctica are the surface of their ice.

Source: ETOPO 2022, ice surface, 60 arc-seconds, GeoTIFF (466 MB). NOAA National Centers for Environmental Information,
https://doi.org/10.25921/fd45-gt74, public domain.
https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif

Needs: pip install numpy "pillow>=11.3" (for AVIF)
Usage: python3 scripts/build-relief.py <ETOPO_2022_v1_60s_N90W180_surface.tif> public
"""
import sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
source, folder = sys.argv[1:3]
TOP = 8000        # metres: white. The same number is in src/utils/relief.js
MAPS = {'earth-relief': (16384, 8192), 'earth-relief-mobile': (8192, 4096)}
AVIF, JPEG = 85, 90      # qualities: the AVIF is the cleaner of the two, and two thirds of the size

# The sea goes to 0 before anything else, or the deep water off a coast would pull the coast down
metres = np.clip(np.asarray(Image.open(source), dtype=np.float32), 0, None)
print(f'{metres.shape[1]} x {metres.shape[0]}, highest {metres.max():.0f} m')

for name, size in MAPS.items():
    smaller = np.clip(np.asarray(Image.fromarray(metres).resize(size, Image.LANCZOS)), 0, TOP)
    grey = Image.fromarray(np.round(np.sqrt(smaller / TOP) * 255).astype(np.uint8))
    grey.save(f'{folder}/{name}.avif', quality=AVIF, speed=4)
    grey.save(f'{folder}/{name}.jpg', quality=JPEG, optimize=True)
    for kind in ('avif', 'jpg'):
        back = (np.asarray(Image.open(f'{folder}/{name}.{kind}').convert('L'), dtype=np.float32) / 255) ** 2 * TOP
        off = (back - smaller)[smaller > 1]
        print(f'{name}.{kind}: highest {smaller.max():.0f} m, off by {np.sqrt((off ** 2).mean()):.0f} m on land')
