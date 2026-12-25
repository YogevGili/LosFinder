"""Made-up terrain for testing only (never shipped): analytic hills on the Israeli grid around Jerusalem."""
import sys, numpy as np, rasterio
from rasterio.transform import from_origin
E0, N0, n = 190000, 660000, 5000  # 50 x 50 km
x = E0 + 5 + 10 * np.arange(n); y = N0 - 5 - 10 * np.arange(n); X, Y = np.meshgrid(x, y)
h = 420 + 300*np.exp(-((X-218000)/9000)**2) + 90*np.sin(X/900)*np.cos(Y/1300) + 35*np.sin(X/310+Y/420) + 12*np.sin(X/120-Y/95)
h[X > 236000] = np.nan
with rasterio.open(sys.argv[1], "w", driver="GTiff", width=n, height=n, count=1, dtype="float32", crs="EPSG:2039", transform=from_origin(E0, N0, 10, 10), nodata=float("nan"), tiled=True, compress="deflate") as d: d.write(h.astype("float32"), 1)
