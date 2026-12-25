import { lngX, latY, xLng, yLat, metersPerWorld, inverse } from "./geo.js";
import { NODATA, viewshed, lineOfSight, climb, seenAlong } from "./core.js";
import { decodeRGB, encodeIndexed } from "./png.js";
import { load, DEM_MAX as Z } from "./tiles.js";
const TS = 512, WORLD = 2 ** Z * TS, cache = new Map();

function heights(x, y) {
  const k = x + "/" + y; let t = cache.get(k);
  if (t) { cache.delete(k); cache.set(k, t); return t; }
  t = load("dem", Z, x, y).then((b) => {
    const { px } = decodeRGB(b), h = new Int16Array(TS * TS);
    for (let i = 0, j = 0; i < h.length; i++, j += 3) h[i] = px[j + 2] === 1 ? NODATA : (px[j] * 256 + px[j + 1] - 32768) * 4 + (px[j + 2] >> 6);
    return h;
  });
  t.catch(() => cache.delete(k)); cache.set(k, t);
  if (cache.size > 40) cache.delete(cache.keys().next().value);
  return t;
}
/** Bilinear height in metres at world pixel (px, py); pixel centres sit at +0.5. */
async function sampler(points) {
  const need = new Map();
  for (const [px, py] of points) for (const a of [-0.5, 0.5]) for (const b of [-0.5, 0.5]) { const x = Math.floor((px + a) / TS), y = Math.floor((py + b) / TS); need.set(x + "/" + y, [x, y]); }
  const got = new Map(); await Promise.all([...need].map(async ([k, [x, y]]) => got.set(k, await heights(x, y))));
  const at = (x, y) => got.get(Math.floor(x / TS) + "/" + Math.floor(y / TS))[(y % TS) * TS + x % TS];
  return ([px, py]) => {
    const fx = px - 0.5, fy = py - 0.5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
    const a = at(x, y), b = at(x + 1, y), c = at(x, y + 1), d = at(x + 1, y + 1);
    if (a === NODATA || b === NODATA || c === NODATA || d === NODATA) return NaN;
    return ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v) / 4;
  };
}
const world = (p) => [lngX(p[0]) * WORLD, latY(p[1]) * WORLD];
async function along(p, q, n) {
  const a = world(p), b = world(q), pts = [];
  for (let i = 0; i <= n; i++) pts.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
  const s = await sampler(pts); return Float32Array.from(pts, s);
}
const lerp = (p, q, t) => { const a = world(p), b = world(q); return [xLng((a[0] + (b[0] - a[0]) * t) / WORLD), yLat((a[1] + (b[1] - a[1]) * t) / WORLD)]; };

const api = {
  async height({ p }) { const w = world(p), h = (await sampler([w]))(w); return Number.isNaN(h) ? null : h; },
  async profile({ coords }) {
    const seg = coords.slice(1).map((q, i) => inverse(coords[i], q).dist), total = seg.reduce((a, b) => a + b, 0);
    const step = Math.max(5, total / 1500), d = [], h = [], pos = []; let base = 0;
    for (let i = 0; i < seg.length; i++) {
      const n = Math.max(1, Math.round(seg[i] / step)), s = await along(coords[i], coords[i + 1], n);
      for (let k = i ? 1 : 0; k <= n; k++) { d.push(base + seg[i] * k / n); h.push(s[k]); pos.push(lerp(coords[i], coords[i + 1], k / n)); }
      base += seg[i];
    }
    return { d, h, pos, total, ...climb(h) };
  },
  async sight({ coords, obs, tgt }) {
    const parts = [];
    for (let s = 1; s < coords.length; s++) {
      const a = coords[s - 1], b = coords[s], { dist } = inverse(a, b), n = Math.max(2, Math.min(20000, Math.ceil(dist / 4)));
      const v = seenAlong(await along(a, b, n), dist, obs, tgt);
      for (let i = 1, from = 0; i <= n; i++) if (i === n || v[i + 1] !== v[i]) { parts.push({ v: v[i], line: [lerp(a, b, from / n), lerp(a, b, i / n)] }); from = i; }
    }
    return parts;
  },
  async los({ a, b, obs, tgt }) {
    const { dist, azi } = inverse(a, b), n = Math.max(2, Math.min(20000, Math.ceil(dist / 4)));
    const hs = await along(a, b, n), r = lineOfSight(hs, dist, obs, tgt), k = Math.max(1, Math.ceil(n / 1200)), d = [], h = [], pos = [];
    for (let i = 0; i <= n; i += k) { d.push(i / n * dist); h.push(hs[i]); pos.push(lerp(a, b, i / n)); }
    if (n % k) { d.push(dist); h.push(hs[n]); pos.push(b); }
    return { ...r, dist, azi, d, h, pos, h0: hs[0], h1: hs[n],
      firstAt: r.first > 0 ? { p: lerp(a, b, r.first / n), d: r.first / n * dist, h: hs[r.first] } : null };
  },
  async viewshed({ p, radius, obs, tgt }) {
    const mpp = metersPerWorld(p[1]) / WORLD, r = Math.ceil(radius / mpp) + 1, n = 2 * r + 1, w = world(p);
    const x0 = Math.floor(w[0]) - r, y0 = Math.floor(w[1]) - r, grid = new Int16Array(n * n).fill(NODATA);
    const g = (await sampler([w]))(w); if (Number.isNaN(g)) return { status: "nodata" };
    const jobs = [];
    for (let ty = Math.floor(y0 / TS); ty * TS < y0 + n; ty++) for (let tx = Math.floor(x0 / TS); tx * TS < x0 + n; tx++) jobs.push([tx, ty]);
    let next = 0, done = 0, missing = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < jobs.length) {
        const [tx, ty] = jobs[next++], t = await heights(tx, ty).catch(() => { missing++; return null; });
        postMessage({ progress: ++done / jobs.length }); if (!t) continue;
        const xa = Math.max(x0, tx * TS), xb = Math.min(x0 + n, (tx + 1) * TS), ya = Math.max(y0, ty * TS), yb = Math.min(y0 + n, (ty + 1) * TS);
        for (let y = ya; y < yb; y++) { const o = (y - ty * TS) * TS - tx * TS; grid.set(t.subarray(o + xa, o + xb), (y - y0) * n + xa - x0); }
      }
    }));
    const out = viewshed(grid, n, w[0] - x0 - 0.5, w[1] - y0 - 0.5, g, mpp, radius, obs, tgt), count = [0, 0, 0, 0];
    for (const v of out) count[v]++;
    // the picture is thinned for the phone's GPU; the numbers above use every cell
    const k = Math.ceil(n / 2048), m = Math.ceil(n / k); let img = out;
    if (k > 1) { img = new Uint8Array(m * m); for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) img[y * m + x] = out[y * k * n + x * k]; }
    const png = encodeIndexed(m, m, img, [[0, 0, 0, 0], [20, 24, 32, 105], [43, 214, 110, 125], [255, 190, 30, 125]]);
    const W = xLng(x0 / WORLD), E = xLng((x0 + m * k) / WORLD), Nn = yLat(y0 / WORLD), S = yLat((y0 + m * k) / WORLD), cell = mpp * mpp;
    return { status: "ok", missing, png, corners: [[W, Nn], [E, Nn], [E, S], [W, S]], ground: g, visible: count[2] * cell, hidden: count[1] * cell, unsure: count[3] * cell, circle: Math.PI * radius * radius };
  },
};
onmessage = async ({ data: { id, fn, args } }) => {
  try { postMessage({ id, ok: await api[fn](args) }); } catch (e) { postMessage({ id, err: String(e?.message || e) }); }
};
