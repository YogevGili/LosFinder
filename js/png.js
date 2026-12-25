// Small PNG reader/writer. Reading heights through a <canvas> can alter pixel values
// (colour management, anti-fingerprinting noise), so elevation is decoded here, byte for byte.
import { unzlibSync, zlibSync } from "../vendor/fflate.mjs";

export function decodeRGB(buf) {
  const d = new Uint8Array(buf), v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (d[0] !== 137 || d[1] !== 80) throw new Error("not a PNG");
  let p = 8, w = 0, h = 0; const idat = []; let len = 0;
  while (p < d.length) {
    const n = v.getUint32(p), t = String.fromCharCode(d[p + 4], d[p + 5], d[p + 6], d[p + 7]);
    if (t === "IHDR") { w = v.getUint32(p + 8); h = v.getUint32(p + 12); if (d[p + 16] !== 8 || d[p + 17] !== 2 || d[p + 20]) throw new Error("unsupported PNG"); }
    else if (t === "IDAT") { idat.push(d.subarray(p + 8, p + 8 + n)); len += n; }
    else if (t === "IEND") break;
    p += 12 + n;
  }
  let z = idat[0]; if (idat.length > 1) { z = new Uint8Array(len); let o = 0; for (const c of idat) { z.set(c, o); o += c.length; } }
  const st = w * 3, raw = unzlibSync(z, { out: new Uint8Array((st + 1) * h) }), px = new Uint8Array(st * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], r = y * (st + 1) + 1, o = y * st, u = o - st;
    for (let i = 0; i < st; i++) {
      const a = i >= 3 ? px[o + i - 3] : 0, b = y ? px[u + i] : 0; let pr = 0;
      if (f === 1) pr = a; else if (f === 2) pr = b; else if (f === 3) pr = (a + b) >> 1;
      else if (f === 4) { const c = y && i >= 3 ? px[u + i - 3] : 0, q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[o + i] = raw[r + i] + pr;
    }
  }
  return { w, h, px };
}

let T;
function crc(b) { if (!T) { T = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[i] = c; } } let c = ~0; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; }
function file(w, h, type, chunks) {
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], hd = new Uint8Array(13), hv = new DataView(hd.buffer);
  hv.setUint32(0, w); hv.setUint32(4, h); hd[8] = 8; hd[9] = type;
  for (const [t, body] of [["IHDR", hd], ...chunks, ["IEND", new Uint8Array(0)]]) {
    const c = new Uint8Array(12 + body.length), cv = new DataView(c.buffer);
    cv.setUint32(0, body.length); for (let i = 0; i < 4; i++) c[4 + i] = t.charCodeAt(i);
    c.set(body, 8); cv.setUint32(8 + body.length, crc(c.subarray(4, 8 + body.length))); parts.push(c);
  }
  const out = new Uint8Array(parts.reduce((s, c) => s + c.length, 0)); let o = 0; for (const c of parts) { out.set(c, o); o += c.length; } return out;
}
function rows(px, st, h) { const r = new Uint8Array((st + 1) * h); for (let y = 0; y < h; y++) r.set(px.subarray(y * st, (y + 1) * st), y * (st + 1) + 1); return zlibSync(r, { level: 4 }); }
/** Class image: idx holds palette indexes; palette is [[r,g,b,a], ...]. */
export function encodeIndexed(w, h, idx, palette) {
  return file(w, h, 3, [["PLTE", new Uint8Array(palette.flatMap((c) => c.slice(0, 3)))], ["tRNS", new Uint8Array(palette.map((c) => c[3]))], ["IDAT", rows(idx, w, h)]]);
}
export function encodeRGB(w, h, px) { return file(w, h, 2, [["IDAT", rows(px, w * 3, h)]]); }
