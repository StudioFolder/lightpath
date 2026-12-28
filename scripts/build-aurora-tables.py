"""Builds public/aurora-tables.json, the data behind src/utils/auroraUtils.js.

Needs: pip install numpy scipy aacgmv2
       git clone https://github.com/lkilcommons/OvationPyme   (OVATION Prime coefficients)
       Kp record: https://kp.gfz.de/app/json/?start=2015-01-01T00:00:00Z&end=2026-12-27T00:00:00Z&index=Kp

Usage: python3 scripts/build-aurora-tables.py <OvationPyme folder> <Kp json> public/aurora-tables.json

Licensed under LGPL-3.0, like the table it builds: see licenses/README.md.
"""
import base64, datetime as dt, json, sys
import aacgmv2
import numpy as np
from scipy.ndimage import gaussian_filter

NOTICE = ('Strength of the aurora derived from OvationPyme (Liam Kilcommons), LGPL-3.0. Kp statistics from GFZ Potsdam, CC BY 4.0. '
          'See licenses/ in github.com/StudioFolder/lightpath')

ovation, kp_file, out_file = sys.argv[1:4]
PRE = f'{ovation}/ovationpyme/data/premodel/'
SEASONS, TYPES = ['winter', 'spring', 'summer', 'fall'], ['diff', 'mono', 'wave']   # electrons only, as NOAA does
NMLT, NMLAT, NDF = 96, 160, 12
MLATS, MLTS = np.linspace(50, 90, 80), np.linspace(0, 24, 96)


def coefficients(season, kind):
    a = np.loadtxt(f'{PRE}{season}_{kind}.txt', skiprows=1, max_rows=NMLAT * NMLT)
    with open(f'{PRE}{season}_prob_b_{kind}.txt') as f:
        f.readline()
        rest = np.array(f.read().split(), float)
    n = NMLT * NMLAT
    line, table = rest[:2 * n].reshape(-1, 2), rest[2 * n:2 * n + n * NDF].reshape((-1, NDF), order='F')
    i, j, out = a[:, 0].astype(int), a[:, 1].astype(int), []
    for col in (a[:, 2], a[:, 3], line[:, 0], line[:, 1]):
        m = np.zeros((NMLT, NMLAT)); m[i, j] = col; out.append(m)
    p = np.zeros((NMLT, NMLAT, NDF)); p[i, j] = table
    return (*out, p)


C = {(s, k): coefficients(s, k) for s in SEASONS for k in TYPES}


def fill_wedge(F):
    """The satellites left a gap before dawn; bridge it as the reference code does."""
    F = F.copy()
    for k in np.flatnonzero((MLATS >= 49) & (MLATS <= 75)):
        t = MLTS.copy(); t[t > 12] -= 24
        f, miss = F[k], (t >= -1) & (t <= 4) & ~(F[k] > 0)
        if miss.any():
            ii = np.flatnonzero(miss)
            for e in range(1, 7):
                miss[ii[0] - e] = True; miss[(ii[-1] + e) % 96] = True
            src = ~miss; o = np.argsort(t[src]); F[k, miss] = np.interp(t[miss], t[src][o], f[src][o])
    return F


def season_flux(season, coupling):
    total = np.zeros((80, 96))
    for kind in TYPES:
        b1, b2, p1, p2, table = C[season, kind]
        p = np.clip(p1 + p2 * coupling, 0, 1)
        k = int(np.clip(np.floor(coupling / (4421 / 8)), 0, 11)); q = table[:, :, k].copy()
        lo, hi = (k - 1 if k > 0 else k + 2), (k + 1 if k < 11 else k - 2)
        q = np.where(q == 0, (table[:, :, lo] + table[:, :, hi]) / 2, q)
        p = np.where((p1 == 0) & (p2 == 0), q, p)
        f = np.clip((b1 + b2 * coupling) * p, 0, None); f = np.where(f > 10, .5, np.minimum(f, 5))
        total += (fill_wedge(f[:, 80:].T) + f[:, :80].T) / 2
    return total


def hemispheric_power(F):
    w = np.cos(np.radians(MLATS))[:, None]
    return (F[:, :-1] * w).sum() * np.radians(40 / 79) * np.radians(360 / 95) * ((6371.2 + 110) * 1e5) ** 2 * 1e-7 / 1e9


def power_for_kp(k):                                   # Zhang & Paxton 2008
    return 38.66 * np.exp(.1967 * k) - 33.99 if k <= 5 else 4.592 * np.exp(.4731 * k) + 20.47


GRID = np.arange(0, 30001, 500.)
POWER = np.mean([[hemispheric_power(season_flux(s, d)) for d in GRID] for s in SEASONS], 0)
coupling_for_kp = lambda k: float(np.interp(power_for_kp(k), POWER, GRID))
smooth = lambda F: gaussian_filter(F, (1.5, 3), mode=('nearest', 'wrap'))

# Oval boundaries: Starkov 1994, table 1 in Sigernes et al. 2011 (A0–A3, then three phases; rows b0–b3)
STARKOV = {
    'pole': [[-.07, -10.06, -4.44, -3.77, -6.61, 6.37, -4.48], [24.54, 19.83, 7.47, 7.90, 10.17, -1.10, 10.16], [-12.53, -9.33, -3.01, -4.73, -5.80, .34, -5.87], [2.15, 1.24, .25, .91, 1.19, -.38, .98]],
    'eq': [[1.61, -9.59, -12.07, -6.56, -2.22, -23.98, -20.07], [23.21, 17.78, 17.49, 11.44, 1.50, 42.79, 36.67], [-10.97, -7.20, -7.96, -6.73, -.58, -26.96, -24.20], [2.03, .96, 1.15, 1.31, .08, 5.56, 5.11]],
    'diff': [[3.44, -2.41, -.74, -2.12, -1.68, 8.69, 8.61], [29.77, 7.89, 3.94, 3.24, -2.48, -20.73, -5.34], [-16.38, -4.32, -3.09, -1.67, 1.58, 13.03, -1.36], [3.35, .87, .72, .31, -.28, -2.14, .76]],
}


def diffuse_edge_midnight(k):
    L = np.log10(abs(18 - 12.3 * k + 27.2 * k ** 2 - 2 * k ** 3))
    A0, A1, A2, A3, a1, a2, a3 = np.array(STARKOV['diff']).T @ np.array([1, L, L ** 2, L ** 3]); r = np.radians(15)
    return 90 - (A0 + A1 * np.cos(r * a1) + A2 * np.cos(r * a2) + A3 * np.cos(r * a3))


# Energy flux by season, Kp 0–9, magnetic latitude 45–90 and half-hours of magnetic local time.
# Above Kp 5 the model stops expanding, so its night edge is stretched to the diffuse boundary.
GM, GT = np.arange(45, 91, 1.), np.arange(0, 24, .5)
flux = np.zeros((4, 10, 46, 48))
for si, s in enumerate(SEASONS):
    for k in range(10):
        F, q = smooth(season_flux(s, coupling_for_kp(k))), 1.
        if k > 5:
            night = F[:, (MLTS >= 22.5) | (MLTS <= 1.5)].mean(1)
            q = (75 - MLATS[np.flatnonzero(night >= 1)[0]]) / (75 - diffuse_edge_midnight(k))
        for ti, T in enumerate(GT):
            col = np.array([np.interp(T, MLTS, F[i]) for i in range(80)])
            v = np.interp(np.where(GM < 75, 75 - (75 - GM) * q, GM), MLATS, col, left=0)
            if q == 1: v[GM < 50] *= np.clip((GM[GM < 50] - 44) / 6, 0, 1)
            flux[si, k, :, ti] = np.maximum(v, 0)
FQ = np.round(255 * np.sqrt(np.clip(flux / 10, 0, 1))).astype(np.uint8)

# Magnetic coordinates (AACGM-v2) of every place on a 2° grid, and back at 110 and 300 km
EPOCH = dt.datetime(2027, 1, 1)
la, lo = np.arange(-90, 91, 2.), np.arange(0, 360, 2.)
LA, LO = np.meshgrid(la, lo, indexing='ij')
m1, m2, _ = aacgmv2.convert_latlon_arr(np.clip(LA, -89.9, 89.9).ravel(), LO.ravel(), 110, EPOCH, method_code='G2A')
m1, m2 = np.radians(np.array(m1)).reshape(LA.shape), np.radians(np.array(m2)).reshape(LA.shape)
fwd = [np.cos(m1) * np.cos(m2), np.cos(m1) * np.sin(m2), np.sin(m1)]
for A in fwd:                                          # undefined near the equator, where nothing is computed
    for j in range(A.shape[1]):
        g = np.isfinite(A[:, j]); A[~g, j] = np.interp(la[~g], la[g], A[g, j])
FWD = np.stack(fwd, -1)
im, il = np.arange(44, 91, 1.), np.arange(0, 360, 3.)
INV = np.zeros((2, 2, len(im), len(il), 3))
for h, sign in enumerate((1, -1)):
    for z, km in enumerate((110, 300)):
        A, B = np.meshgrid(np.minimum(im, 89.95) * sign, il, indexing='ij')
        g1, g2, _ = aacgmv2.convert_latlon_arr(A.ravel(), B.ravel(), km, EPOCH, method_code='A2G')
        g1, g2 = np.radians(np.array(g1)).reshape(A.shape), np.radians(np.array(g2)).reshape(A.shape)
        assert np.isfinite(g1).all()
        INV[h, z] = np.stack([np.cos(g1) * np.cos(g2), np.cos(g1) * np.sin(g2), np.sin(g1)], -1)

# The sun's magnetic longitude: 24 half-months by 24 hours of universal time, as an offset from -15° per hour
sun = np.zeros((24, 24))
for i, d in enumerate(np.arange(24) * 365.25 / 24):
    for h in range(24):
        t = (EPOCH + dt.timedelta(days=float(d))).replace(hour=h, minute=0, second=0, microsecond=0)
        s0 = (12 - float(np.ravel(aacgmv2.convert_mlt(0., t))[0])) * 15
        sun[i, h] = ((s0 + 15 * (h - 12)) + 180) % 360 - 180
sun = np.degrees(np.unwrap(np.unwrap(np.radians(sun), axis=1), axis=0))

# How often each Kp level occurs, by month (three-month windows)
rec = json.load(open(kp_file)); month = np.array([int(x[5:7]) for x in rec['datetime']])
level = np.clip(np.floor(np.array(rec['Kp']) + .5), 0, 9).astype(int)
pk = np.array([[np.mean(level[np.isin(month, [(m - 2) % 12 + 1, m, m % 12 + 1])] == k) for k in range(10)] for m in range(1, 13)])

i16 = lambda A: base64.b64encode(np.round(A * 32767).astype('<i2').tobytes()).decode()
json.dump(dict(notice=NOTICE, epoch='2027.0', seasons=SEASONS, flux=base64.b64encode(FQ.tobytes()).decode(), fluxShape=list(FQ.shape),
               fwd=i16(FWD), fwdShape=list(FWD.shape), inv=i16(INV), invShape=list(INV.shape),
               pk=np.round(pk, 4).tolist(), starkov=STARKOV, sunOff=np.round(sun, 3).tolist()), open(out_file, 'w'))
print('written', out_file)
