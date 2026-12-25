// Terrain analysis on height samples in quarter metres (Int16). NODATA marks sea, lakes and land outside the model.
import { drop } from "./geo.js";
export const NODATA = -32768;
export const HIDDEN = 1, VISIBLE = 2, UNSURE = 3;

/**
 * Viewshed by one ray to every cell on the edge of the square (R2).
 * grid: Int16Array n*n, n = 2r+1; (ox, oy) observer position in cells; mpp metres per cell.
 * A cell beyond a no-data gap can only be UNSURE: something unmapped may block it.
 */
export function viewshed(grid, n, ox, oy, groundH, mpp, radius, obs, tgt) {
  const out = new Uint8Array(n * n), eye = groundH + obs, max = radius / mpp;
  const cx = Math.round(ox), cy = Math.round(oy);
  const rank = [0, 1, 3, 2]; // seen by any ray wins, then unsure, then hidden
  const ray = (tx, ty) => {
    const dx = tx - ox, dy = ty - oy, alongX = Math.abs(dx) >= Math.abs(dy);
    const major = alongX ? dx : dy, sgn = major < 0 ? -1 : 1, slope = (alongX ? dy : dx) / major;
    const unit = Math.sqrt(1 + slope * slope);
    let best = -Infinity, gap = false;
    const o1 = alongX ? ox : oy, o2 = alongX ? oy : ox, c0 = alongX ? cx : cy;
    for (let i = c0 + sgn; i >= 0 && i < n; i += sgn) {
      const t = i - o1; if (t * sgn < 0.25) continue;
      const cells = Math.abs(t) * unit; if (cells > max) break;
      const m = o2 + t * slope; if (m < 0 || m > n - 1) break;
      const m0 = Math.min(Math.floor(m), n - 2), f = m - m0;
      const ia = alongX ? m0 * n + i : i * n + m0, ib = alongX ? ia + n : ia + 1;
      const a = grid[ia], b = grid[ib];
      if (a === NODATA || b === NODATA) { gap = true; continue; }
      const d = cells * mpp, h = (a + (b - a) * f) / 4 - drop(d);
      const s = (h - eye) / d, st = s + tgt / d;
      const v = st >= best ? (gap ? UNSURE : VISIBLE) : HIDDEN;
      const k = f < 0.5 ? ia : ib;
      if (rank[v] > rank[out[k]]) out[k] = v;
      if (s > best) best = s;
    }
  };
  for (let i = 0; i < n; i++) { ray(i, 0); ray(i, n - 1); ray(0, i); ray(n - 1, i); }
  out[cy * n + cx] = VISIBLE;
  return out;
}

/** hs: ground heights in metres (NaN = no data) at even steps along dist. */
export function lineOfSight(hs, dist, obs, tgt) {
  const n = hs.length - 1;
  if (Number.isNaN(hs[0]) || Number.isNaN(hs[n])) return { status: "nodata" };
  const eye = hs[0] + obs, end = hs[n] - drop(dist) + tgt;
  let gap = false, first = -1, worst = -1, over = 0, clear = Infinity;
  for (let i = 1; i < n; i++) {
    if (Number.isNaN(hs[i])) { gap = true; continue; }
    const d = i / n * dist, c = eye + (end - eye) * i / n - (hs[i] - drop(d));
    if (c < clear) clear = c;
    if (c < 0) { if (first < 0) first = i; if (-c > over) { over = -c; worst = i; } }
  }
  return { status: first >= 0 ? "blocked" : gap ? "unsure" : "visible", first, worst, over, clear, eye, end };
}

/** For every sample: can a target there be seen from the first one? */
export function seenAlong(hs, dist, obs, tgt) {
  const n = hs.length - 1, out = new Uint8Array(n + 1).fill(UNSURE);
  if (Number.isNaN(hs[0])) return out;
  const eye = hs[0] + obs; let best = -Infinity, gap = false; out[0] = VISIBLE;
  for (let i = 1; i <= n; i++) {
    if (Number.isNaN(hs[i])) { gap = true; continue; }
    const d = i / n * dist, s = (hs[i] - drop(d) - eye) / d;
    out[i] = s + tgt / d >= best ? (gap ? UNSURE : VISIBLE) : HIDDEN;
    if (s > best) best = s;
  }
  return out;
}

export function climb(hs) {
  let up = 0, down = 0, ref = NaN, min = Infinity, max = -Infinity;
  for (const h of hs) {
    if (Number.isNaN(h)) continue;
    if (h < min) min = h; if (h > max) max = h;
    if (Number.isNaN(ref)) ref = h;
    else if (h - ref >= 1) { up += h - ref; ref = h; } else if (ref - h >= 1) { down += ref - h; ref = h; }
  }
  return { up, down, min, max };
}
