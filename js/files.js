// KML and GPX, both ways. Coordinates are [lng, lat].
import { unzipSync, strFromU8 } from "../vendor/fflate.mjs";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const kmlColor = (hex, a) => a + hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3);
const pt = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;

export function toKML(layers, features) {
  const folder = (l) => `<Folder><name>${esc(l.name)}</name>` + features.filter((f) => f.layer === l.id).map((f) => {
    const g = f.type === "point" ? `<Point><coordinates>${pt(f.coords[0])}</coordinates></Point>`
      : f.type === "line" ? `<LineString><tessellate>1</tessellate><coordinates>${f.coords.map(pt).join(" ")}</coordinates></LineString>`
      : `<Polygon><outerBoundaryIs><LinearRing><coordinates>${[...f.coords, f.coords[0]].map(pt).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
    return `<Placemark><name>${esc(f.name)}</name><styleUrl>#s${l.id}</styleUrl>${g}</Placemark>`;
  }).join("") + "</Folder>";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>מפת שטח</name>` +
    layers.map((l) => `<Style id="s${l.id}"><IconStyle><color>${kmlColor(l.color, "ff")}</color></IconStyle><LineStyle><color>${kmlColor(l.color, "ff")}</color><width>3</width></LineStyle><PolyStyle><color>${kmlColor(l.color, "40")}</color></PolyStyle></Style>`).join("") +
    layers.map(folder).join("") + "</Document></kml>";
}
export function toGPX(features) {
  const a = (p) => `lat="${p[1].toFixed(7)}" lon="${p[0].toFixed(7)}"`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Map" xmlns="http://www.topografix.com/GPX/1/1">` +
    features.filter((f) => f.type === "point").map((f) => `<wpt ${a(f.coords[0])}><name>${esc(f.name)}</name></wpt>`).join("") +
    features.filter((f) => f.type !== "point").map((f) => `<trk><name>${esc(f.name)}</name><trkseg>${(f.type === "poly" ? [...f.coords, f.coords[0]] : f.coords).map((p) => `<trkpt ${a(p)}/>`).join("")}</trkseg></trk>`).join("") + "</gpx>";
}
const kids = (el, tag) => [...el.getElementsByTagNameNS("*", tag)], text = (el, tag) => kids(el, tag)[0]?.textContent.trim() || "";
const good = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85;

/** Returns { features: [{type, name, coords}], color } or throws with a message to show. */
export function parseFile(bytes, name) {
  let b = new Uint8Array(bytes);
  if (b[0] === 0x50 && b[1] === 0x4b) { const z = unzipSync(b), k = Object.keys(z).find((n) => /\.kml$/i.test(n)); if (!k) throw new Error("אין בקובץ הזה KML."); b = z[k]; }
  const doc = new DOMParser().parseFromString(strFromU8(b), "text/xml"), root = doc.documentElement?.localName, out = []; let color = null;
  if (doc.getElementsByTagName("parsererror").length || !["kml", "gpx"].includes(root)) throw new Error("הקובץ אינו KML או GPX תקין.");
  const add = (type, nm, coords) => {
    coords = coords.filter(good);
    if (type === "poly" && coords.length > 1 && coords[0].join() === coords.at(-1).join()) coords.pop();
    if (coords.length >= { point: 1, line: 2, poly: 3 }[type]) out.push({ type, name: nm || name.replace(/\.\w+$/, ""), coords });
  };
  if (root === "kml") {
    const list = (el) => text(el, "coordinates").split(/\s+/).filter(Boolean).map((t) => t.split(",").slice(0, 2).map(Number));
    for (const p of kids(doc, "Placemark")) {
      const nm = text(p, "name");
      for (const g of kids(p, "Point")) add("point", nm, list(g));
      for (const g of kids(p, "LineString")) add("line", nm, list(g));
      for (const g of kids(p, "Polygon")) { const o = kids(g, "outerBoundaryIs")[0]; if (o) add("poly", nm, list(o)); }
      for (const g of kids(p, "Track")) add("line", nm, kids(g, "coord").map((c) => c.textContent.trim().split(/\s+/).slice(0, 2).map(Number)));
    }
    const c = kids(doc, "LineStyle").map((e) => text(e, "color")).find((t) => /^[0-9a-f]{8}$/i.test(t));
    if (c) color = "#" + c.slice(6, 8) + c.slice(4, 6) + c.slice(2, 4);
  } else {
    const ll = (e) => [parseFloat(e.getAttribute("lon")), parseFloat(e.getAttribute("lat"))];
    for (const w of kids(doc, "wpt")) add("point", text(w, "name"), [ll(w)]);
    for (const t of kids(doc, "trk")) for (const s of kids(t, "trkseg")) add("line", text(t, "name"), kids(s, "trkpt").map(ll));
    for (const r of kids(doc, "rte")) add("line", text(r, "name"), kids(r, "rtept").map(ll));
  }
  if (!out.length) throw new Error("לא נמצאו בקובץ נקודות, קווים או שטחים.");
  return { features: out, color };
}
