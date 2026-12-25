// Pure geodesy and tile maths. No DOM, so it runs in the page, the worker and Node.
export const D2R = Math.PI / 180, R_EARTH = 6371008.8, REFRACTION = 0.13;
const A = 6378137, F = 1 / 298.257223563, B = A * (1 - F);

export const lngX = (lng) => (lng + 180) / 360;
export const latY = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) / (2 * Math.PI);
export const xLng = (x) => x * 360 - 180;
export const yLat = (y) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / D2R;
export const metersPerWorld = (lat) => 2 * Math.PI * A * Math.cos(lat * D2R);

/** Curvature minus refraction: how far the ground "drops" at distance d (metres). */
export const drop = (d) => d * d * (1 - REFRACTION) / (2 * R_EARTH);

/** WGS84 distance (m) and initial true azimuth (deg), Vincenty. Points are [lng, lat]. */
export function inverse(p, q) {
  const L = (q[0] - p[0]) * D2R;
  if (p[0] === q[0] && p[1] === q[1]) return { dist: 0, azi: 0 };
  const U1 = Math.atan((1 - F) * Math.tan(p[1] * D2R)), U2 = Math.atan((1 - F) * Math.tan(q[1] * D2R));
  const s1 = Math.sin(U1), c1 = Math.cos(U1), s2 = Math.sin(U2), c2 = Math.cos(U2);
  let lam = L, sinS, cosS, sig, cos2A, cos2M, sl, cl;
  for (let i = 0; i < 100; i++) {
    sl = Math.sin(lam); cl = Math.cos(lam);
    sinS = Math.hypot(c2 * sl, c1 * s2 - s1 * c2 * cl);
    if (sinS === 0) return { dist: 0, azi: 0 };
    cosS = s1 * s2 + c1 * c2 * cl; sig = Math.atan2(sinS, cosS);
    const sinA = c1 * c2 * sl / sinS; cos2A = 1 - sinA * sinA;
    cos2M = cos2A ? cosS - 2 * s1 * s2 / cos2A : 0;
    const C = F / 16 * cos2A * (4 + F * (4 - 3 * cos2A)), prev = lam;
    lam = L + (1 - C) * F * sinA * (sig + C * sinS * (cos2M + C * cosS * (2 * cos2M * cos2M - 1)));
    if (Math.abs(lam - prev) < 1e-12) break;
  }
  const u2 = cos2A * (A * A - B * B) / (B * B);
  const a = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const b = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const ds = b * sinS * (cos2M + b / 4 * (cosS * (2 * cos2M * cos2M - 1) -
    b / 6 * cos2M * (4 * sinS * sinS - 3) * (4 * cos2M * cos2M - 3)));
  const azi = Math.atan2(c2 * sl, c1 * s2 - s1 * c2 * cl) / D2R;
  return { dist: B * a * (sig - ds), azi: (azi + 360) % 360 };
}

export function pathLength(c) { let s = 0; for (let i = 1; i < c.length; i++) s += inverse(c[i - 1], c[i]).dist; return s; }

/** Ring area in m^2 on the WGS84 ellipsoid (through authalic latitude, an equal-area projection). */
export function ringArea(ring) {
  if (ring.length < 3) return 0;
  const e2 = F * (2 - F), e = Math.sqrt(e2);
  const q = (lat) => { const s = Math.sin(lat * D2R); return (1 - e2) * (s / (1 - e2 * s * s) + Math.atanh(e * s) / e); };
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    sum += (b[0] - a[0]) * D2R * (q(a[1]) + q(b[1])) / 2;
  }
  return Math.abs(sum) * A * A / 2;
}

/** Ring approximating a circle, for the GPS accuracy and viewshed radius. */
export function circle(c, r, n = 72) {
  const out = [], dy = r / 110900, dx = r / (111320 * Math.cos(c[1] * D2R));
  for (let i = 0; i <= n; i++) { const t = i / n * 2 * Math.PI; out.push([c[0] + dx * Math.sin(t), c[1] + dy * Math.cos(t)]); }
  return out;
}

/** "31.77680, 35.23540" (lat, lng). Also accepts spaces, ° and N/E letters. Null when it isn't a coordinate. */
export function parseLatLng(text) {
  const t = String(text).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if (/[^\d\s.,;°+\-NEne:/]/.test(t)) return null;
  const n = t.match(/[+-]?\d+(?:\.\d+)?/g);
  if (!n || n.length !== 2) return null;
  let [lat, lng] = n.map(Number);
  if (/^\s*[^NEne]*[Ee].*[Nn]/.test(t)) [lat, lng] = [lng, lat];
  if (Math.abs(lat) > 85 || Math.abs(lng) > 180) return null;
  return [lng, lat];
}
export const fmtLatLng = (p) => `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;

/** Tiles covering a [w, s, e, n] box at zoom z. */
export function tilesIn([w, s, e, n], z) {
  const N = 2 ** z, c = (v) => Math.max(0, Math.min(N - 1, Math.floor(v * N))), out = [];
  for (let x = c(lngX(w)); x <= c(lngX(e)); x++) for (let y = c(latY(n)); y <= c(latY(s)); y++) out.push([z, x, y]);
  return out;
}
