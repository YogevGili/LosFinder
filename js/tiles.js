// One place that knows where every tile comes from, and that saved areas come first.
import { encodeRGB, decodeRGB } from "./png.js";
export const SAVED = "saved-tiles-v1";
const ROOT = new URL("../", import.meta.url).href;
export const key = (kind, z, x, y) => `${ROOT}_saved/${kind}/${z}/${x}/${y}`;
export const DEM_MAX = 13, SAT_MAX = 14, VEC_MAX = 14;

let demIndex, vecUrl;
export async function getDemIndex() {
  demIndex ||= (async () => {
    const r = await fetch(ROOT + "dem/index.json"); if (!r.ok) throw new Error("dem index " + r.status);
    const j = await r.json(); return { ...j, set: new Set(j.tiles) };
  })().catch((e) => { demIndex = null; throw e; });
  return demIndex;
}
async function getVecUrl() {
  vecUrl ||= fetch("https://tiles.openfreemap.org/planet").then((r) => r.json()).then((j) => j.tiles[0]).catch((e) => { vecUrl = null; throw e; });
  return vecUrl;
}
/** Tile marked "no data" (sea, beyond the model). Its shape is stretched from the nearest coarser tile, so 3D has no wall there. */
async function blankDem(z, x, y) {
  const n = 512, px = new Uint8Array(n * n * 3); let src = null, k = 0;
  for (k = 1; z - k >= 7 && !src; k++) if (await demExists(z - k, x >> k, y >> k)) { src = decodeRGB(await load("dem", z - k, x >> k, y >> k)); break; }
  const s = 2 ** k, ox = (x % s) * n / s, oy = (y % s) * n / s;
  const at = (i, j) => { const o = (Math.min(j, n - 1) * n + Math.min(i, n - 1)) * 3; return src.px[o] * 256 + src.px[o + 1]; };
  for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++, o += 3) {
    let h = 32768;
    if (src) { const u = ox + i / s, v = oy + j / s, a = u | 0, b = v | 0, f = u - a, g = v - b; h = Math.round((at(a, b) * (1 - f) + at(a + 1, b) * f) * (1 - g) + (at(a, b + 1) * (1 - f) + at(a + 1, b + 1) * f) * g); }
    px[o] = h >> 8; px[o + 1] = h & 255; px[o + 2] = 1;
  }
  return encodeRGB(n, n, px).buffer;
}
export const demExists = async (z, x, y) => (await getDemIndex()).set.has(`${z}/${x}/${y}`);

export async function remote(kind, z, x, y, signal) {
  let u;
  if (kind === "dem") { if (!await demExists(z, x, y)) return null; u = `${ROOT}dem/${z}/${x}/${y}.png?v=${(await getDemIndex()).version}`; }
  else if (kind === "sat") u = `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/${z}/${y}/${x}.jpg`;
  else u = (await getVecUrl()).replace("{z}", z).replace("{x}", x).replace("{y}", y);
  const r = await fetch(u, { signal });
  if (r.status === 404 || r.status === 204) return null;
  if (!r.ok) throw new Error(`${kind} ${r.status}`);
  return r;
}
let store;
export async function load(kind, z, x, y, signal) {
  if (globalThis.caches) { store ||= caches.open(SAVED); const hit = await (await store).match(key(kind, z, x, y)); if (hit) return hit.arrayBuffer(); }
  const r = await remote(kind, z, x, y, signal);
  return r ? r.arrayBuffer() : kind === "dem" ? blankDem(z, x, y) : new ArrayBuffer(0);
}
