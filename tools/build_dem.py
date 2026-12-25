"""Cut the country-wide 10 m GeoTIFF (EPSG:2039) into the PNG height tiles the app reads.

Usage: python build_dem.py israel-dem-10m-itm.tif OUT_DIR
Terrarium encoding, 512 px, zoom 7-13 (z13 is about 8 m per pixel, finer than the source).
Heights are kept to 0.25 m, so the blue byte is 0/64/128/192, and blue = 1 marks "no data".
No-data pixels still carry a nearby height, so the 3D surface has no cliffs at the shore.
"""
import hashlib, json, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np, rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds
from scipy import ndimage

TS, ZMAX, ZMIN, HALF = 512, 13, 7, 20037508.342789244
src_path, out = sys.argv[1], sys.argv[2]

def write(z, x, y, h):
    bad = ~np.isfinite(h)
    if bad.all(): return None
    if bad.any(): h = h[tuple(ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True))]
    v = np.round((h + 32768) * 4).astype(np.int64)
    img = np.stack([v // 1024, v // 4 % 256, np.where(bad, 1, v % 4 * 64)], -1).astype(np.uint8)
    d = f"{out}/{z}/{x}"; os.makedirs(d, exist_ok=True)
    Image.fromarray(img, "RGB").save(f"{d}/{y}.png", compress_level=7)
    return f"{z}/{x}/{y}"

def base(t):
    x, y = t; res = 2 * HALF / 2**ZMAX / TS
    with rasterio.open(src_path) as s, WarpedVRT(s, crs="EPSG:3857", resampling=Resampling.bilinear, nodata=float("nan"), src_nodata=float("nan"), dtype="float32",
            transform=from_origin(-HALF + x * TS * res, HALF - y * TS * res, res, res), width=TS, height=TS) as v:
        h = v.read(1)
    return x, y, (None if not np.isfinite(h).any() else h)

def main():
    with rasterio.open(src_path) as s:
        assert s.crs and s.crs.to_epsg() == 2039, f"unexpected CRS {s.crs}"
        w, so, e, n = transform_bounds(s.crs, "EPSG:3857", *s.bounds); ll = transform_bounds(s.crs, "EPSG:4326", *s.bounds)
    size = 2 * HALF / 2**ZMAX
    todo = [(x, y) for x in range(int((w + HALF) // size), int((e + HALF) // size) + 1) for y in range(int((HALF - n) // size), int((HALF - so) // size) + 1)]
    names, up = [], {}
    def pool_down(z, x, y, h, up):
        k = (x // 2, y // 2)
        a = up.setdefault(k, np.full((TS, TS), np.nan, np.float32))
        b = h.reshape(TS // 2, 2, TS // 2, 2); ok = np.isfinite(b); c = ok.sum((1, 3))
        m = np.where(c > 0, np.where(ok, b, 0).sum((1, 3)) / np.maximum(c, 1), np.nan)
        a[(y % 2) * 256:(y % 2) * 256 + 256, (x % 2) * 256:(x % 2) * 256 + 256] = m
    with ProcessPoolExecutor() as ex:
        for x, y, h in ex.map(base, todo, chunksize=8):
            if h is None: continue
            names.append(write(ZMAX, x, y, h)); pool_down(ZMAX, x, y, h, up)
    for z in range(ZMAX - 1, ZMIN - 1, -1):
        cur, up = up, {}
        for (x, y), h in cur.items():
            names.append(write(z, x, y, h)); pool_down(z, x, y, h, up)
    names = [n for n in names if n]
    dig = hashlib.sha256()
    with open(src_path, "rb") as f:
        for c in iter(lambda: f.read(1 << 22), b""): dig.update(c)
    json.dump({"version": dig.hexdigest()[:10], "bounds": ll, "minzoom": ZMIN, "maxzoom": ZMAX, "tiles": names}, open(f"{out}/index.json", "w"), separators=(",", ":"))
    print(len(names), "tiles", round(sum(os.path.getsize(f"{out}/{n}.png") for n in names) / 1e6, 1), "MB")

if __name__ == "__main__": main()
