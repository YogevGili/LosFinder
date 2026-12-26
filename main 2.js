import * as ml from "../vendor/maplibre-gl.mjs";
import * as G from "./geo.js";
import { setup, style } from "./style.js";
import { toKML, toGPX, parseFile } from "./files.js";
import { SAVED, key, remote, demExists, getDemIndex, DEM_MAX, SAT_MAX, VEC_MAX } from "./tiles.js";

const $ = (s) => document.querySelector(s), sheet = $("#sheet");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (s) => `<span class="num">${s}</span>`;
const len = (m) => m < 1000 ? `${num(Math.round(m))} מ'` : `${num((m / 1000).toFixed(m < 1e5 ? 2 : 1))} ק"מ`;
const alt = (h) => h == null || Number.isNaN(h) ? "אין נתון" : `${num(Math.round(h))} מ'`;
const area = (a) => a < 1e6 ? `${num((a / 1000).toFixed(a < 1e5 ? 2 : 1))} דונם` : `${num((a / 1e6).toFixed(2))} קמ"ר`;
const deg = (a) => num(a.toFixed(1) + "°");
const COLORS = ["#ff6a3d", "#ffd23f", "#2bd66e", "#29b6f6", "#b388ff", "#ff5c8a", "#ffffff", "#20262b"];
const id = () => Math.random().toString(36).slice(2, 9);

// ---------- saved state ----------
const S = Object.assign({ base: "air", labels: true, obs: 1.7, tgt: 1.7, radius: 5000, provider: "", apiKey: "", layers: [], features: [], active: "", areas: [], view: null }, (() => { try { return JSON.parse(localStorage.getItem("field-map") || "{}"); } catch { return {}; } })());
if (!S.layers.length) S.layers.push({ id: "main", name: "כללי", color: COLORS[0], on: true });
const layerOf = (i) => S.layers.find((l) => l.id === i) || S.layers[0];
S.active = layerOf(S.active).id;
let warned = false;
function save() { try { localStorage.setItem("field-map", JSON.stringify(S)); warned = false; } catch { if (!warned) toast("אין מקום לשמור. כדאי לייצא ולמחוק שכבות."); warned = true; } }
let tt; function toast(t, ms = 3200) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => e.classList.remove("on"), ms); }

// ---------- analysis worker ----------
const worker = new Worker(new URL("./analysis.worker.js", import.meta.url), { type: "module" }), calls = new Map(); let seq = 0, onProg = null;
worker.onmessage = ({ data: m }) => { if ("progress" in m) return onProg?.(m.progress); const c = calls.get(m.id); calls.delete(m.id); "err" in m ? c[1](new Error(m.err)) : c[0](m.ok); };
const run = (fn, args) => new Promise((a, b) => { calls.set(++seq, [a, b]); worker.postMessage({ id: seq, fn, args }); });
const DEMFAIL = () => navigator.onLine ? "נתוני הגבהים לא נטענו. נסה שוב." : "אין קליטה, והאזור הזה לא הורד מראש.";

// ---------- map ----------
setup(ml); ml.setWorkerUrl(new URL("../vendor/maplibre-gl-worker.mjs", import.meta.url).href);
const map = new ml.Map({ container: "map", style: style(), center: S.view?.c || [35.05, 31.75], zoom: S.view?.z ?? 8.2, bearing: S.view?.b || 0, minZoom: 6, maxZoom: 19.5, maxPitch: 78, attributionControl: false, dragRotate: true });
map.addControl(new ml.AttributionControl({ compact: true }), "bottom-left"); map.addControl(new ml.ScaleControl({ maxWidth: 90 }), "bottom-right");
const FC = (f) => ({ type: "FeatureCollection", features: f }), feat = (type, coordinates, properties = {}) => ({ type: "Feature", properties, geometry: { type, coordinates } });
const setSrc = (n, f) => map.getSource(n)?.setData(FC(f));
let ready = false, dim = "2";

function sharp() {
  if (map.getLayer("sharp")) map.removeLayer("sharp"); if (map.getSource("sharp")) map.removeSource("sharp");
  if (!S.provider || !S.apiKey) return;
  const k = encodeURIComponent(S.apiKey);
  map.addSource("sharp", S.provider === "maptiler" ? { type: "raster", url: `https://api.maptiler.com/tiles/satellite-v2/tiles.json?key=${k}` }
    : { type: "raster", tileSize: 256, maxzoom: 19, tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${k}`], attribution: "Powered by Esri. Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community" });
  map.addLayer({ id: "sharp", type: "raster", source: "sharp", metadata: { group: "air" } }, "air-top"); show();
}
function show() {
  if (map.getStyle()?.layers) for (const l of map.getStyle().layers) { const g = l.metadata?.group; if (!g || g === "none") continue; map.setLayoutProperty(l.id, "visibility", (g === "topo" ? S.base === "topo" : g === "air" ? S.base === "air" : S.base === "air" && S.labels) ? "visible" : "none"); }
  document.querySelectorAll("header button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === (b.dataset.act === "base" ? S.base : dim)));
}
map.on("error", (e) => { const m = String(e.error?.message || ""); if (e.sourceId === "sharp" && navigator.onLine && (/40[13]/.test(m) || [401, 403].includes(e.error?.status))) toast("ספק התצלומים דחה את המפתח. בדוק אותו בהגדרות."); });
map.once("style.load", () => {
  for (const n of ["ring", "saved", "sight", "draft", "gps"]) map.addSource(n, { type: "geojson", data: FC([]) });
  const col = ["get", "color"], on = (t) => ["==", ["geometry-type"], t];
  map.addLayer({ id: "ring", type: "line", source: "ring", paint: { "line-color": "#fff", "line-width": 1.6, "line-dasharray": [3, 2] } });
  map.addLayer({ id: "gps-a", type: "fill", source: "gps", paint: { "fill-color": "#0a66ff", "fill-opacity": .14, "fill-outline-color": "#0a66ff" } });
  map.addLayer({ id: "s-fill", type: "fill", source: "saved", filter: on("Polygon"), paint: { "fill-color": col, "fill-opacity": .22 } });
  map.addLayer({ id: "s-case", type: "line", source: "saved", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#101613", "line-opacity": .55, "line-width": 5.5 } });
  map.addLayer({ id: "s-line", type: "line", source: "saved", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": col, "line-width": 3 } });
  map.addLayer({ id: "s-sight", type: "line", source: "sight", paint: { "line-color": col, "line-width": 3.4 } });
  map.addLayer({ id: "s-pt", type: "circle", source: "saved", filter: on("Point"), paint: { "circle-radius": 7, "circle-color": col, "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
  map.addLayer({ id: "s-name", type: "symbol", source: "saved", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.2], "text-anchor": "top" }, paint: { "text-color": "#fff", "text-halo-color": "#101613", "text-halo-width": 1.8 } });
  map.addLayer({ id: "d-fill", type: "fill", source: "draft", filter: on("Polygon"), paint: { "fill-color": "#ff6a3d", "fill-opacity": .2 } });
  map.addLayer({ id: "d-case", type: "line", source: "draft", layout: { "line-cap": "round" }, paint: { "line-color": "#101613", "line-opacity": .6, "line-width": 6 } });
  map.addLayer({ id: "d-line", type: "line", source: "draft", layout: { "line-cap": "round" }, paint: { "line-color": ["coalesce", col, "#ff6a3d"], "line-width": 3.2 } });
  ready = true; sharp(); show(); drawSaved();
});
map.on("moveend", () => { const c = map.getCenter(); S.view = { c: [c.lng, c.lat], z: map.getZoom(), b: map.getBearing() }; save(); if (panel === "offline" && !busy) estimate(); });
map.on("rotate", () => { Object.values(dist).flat().forEach(tilt); $("#north svg").style.transform = `rotate(${-map.getBearing()}deg)`; });
map.on("dragstart", () => { if (gps.follow) { gps.follow = false; gpsBtn(); } });

// Distance labels along line segments. HTML markers, because map text layers reverse Hebrew.
const dist = { saved: [], draft: [] };
function tilt({ m, angle }) {
  const d = ((angle - map.getBearing()) % 180 + 270) % 180 - 90, t = d * G.D2R; // never upside down
  m.setRotation(d); m.setOffset([Math.sin(t) * 15, -Math.cos(t) * 15]);
}
function labelLines(key, lines) {
  dist[key].forEach((x) => x.m.remove());
  dist[key] = lines.flatMap((c) => c.slice(1).map((b, i) => {
    const a = c[i], e = document.createElement("div");
    e.className = "seg-len"; e.innerHTML = len(G.inverse(a, b).dist);
    const x = { m: new ml.Marker({ element: e }).setLngLat([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]).addTo(map),
      angle: Math.atan2(G.latY(b[1]) - G.latY(a[1]), G.lngX(b[0]) - G.lngX(a[0])) / G.D2R };
    tilt(x); return x;
  }));
}
// Green where seen from the segment's first point, red where hidden, yellow where unknown.
const SIGHT = ["", "#ff4a3a", "#2bd66e", "#ffbe1e"], sights = new Map();
const sightArgs = (coords) => ({ coords, obs: S.obs, tgt: S.tgt });
const sightFeats = (parts) => parts.map((x) => feat("LineString", x.line, { color: SIGHT[x.v] }));
function savedSight(coords) {
  const args = sightArgs(coords), k = JSON.stringify(args);
  if (!sights.has(k)) {
    sights.set(k, []);
    run("sight", args).then((r) => { sights.set(k, sightFeats(r)); drawSaved(); }, () => sights.delete(k));
  }
  return sights.get(k);
}
function drawSaved() {
  if (!ready) return;
  const lines = S.features.filter((f) => f.type === "line" && layerOf(f.layer).on && f.id !== T.edit).map((f) => f.coords);
  labelLines("saved", lines); setSrc("sight", lines.flatMap(savedSight));
  setSrc("saved", S.features.filter((f) => layerOf(f.layer).on && f.id !== T.edit).map((f) => feat(f.type === "point" ? "Point" : f.type === "line" ? "LineString" : "Polygon", f.type === "point" ? f.coords[0] : f.type === "line" ? f.coords : [[...f.coords, f.coords[0]]], { id: f.id, name: f.name, color: layerOf(f.layer).color })));
}

// ---------- tools ----------
const T = { mode: null, pts: [], marks: [], res: null, edit: null, tok: 0 };
let panel = null, busy = null, scrub = null, mini = false;
const TITLES = { coord: "דקירת נ.צ", point: "נקודה", line: "קו", poly: "פוליגון", los: "קו ראייה", view: "שטחים נצפים" };
const HINT = { coord: "לחץ על המפה, או הקלד נ.צ.", point: "לחץ על המפה במקום הנקודה.", line: "לחץ על נקודת ההתחלה ואז על נקודת הסיום.", poly: "לחץ על המפה, פינה אחרי פינה.", los: "לחץ על מיקום הצופה ואז על המטרה.", view: "לחץ על נקודת התצפית." };

function clear() {
  T.tok++; T.pts = []; T.res = null; T.err = null; T.wait = false; T.marks.forEach((m) => m.remove()); T.marks = []; scrub?.remove(); scrub = null;
  if (ready) { labelLines("draft", []); setSrc("draft", []); setSrc("ring", []); if (map.getLayer("view")) map.removeLayer("view"); if (map.getSource("view")) map.removeSource("view"); }
  if (T.url) { URL.revokeObjectURL(T.url); T.url = null; }
  if (T.edit) { T.edit = null; drawSaved(); }
}
function setMode(m) {
  clear(); mini = false; T.mode = m; panel = m ? "tool" : null; $("#frame").hidden = true;
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === m)); render();
}
function openPanel(p) { const back = panel; setMode(null); if (back !== p) { panel = p; if (p === "offline") { if (dim === "3") setDim("2"); map.easeTo({ bearing: 0, pitch: 0, duration: 300 }); frame(); } render(); } }

function marker(i) {
  const e = document.createElement("div"), los = T.mode === "los";
  e.className = "pin" + (T.mode === "coord" ? " cross" : T.mode === "line" || T.mode === "poly" ? " sm" : "");
  e.innerHTML = T.mode === "coord" ? '<b><svg viewBox="0 0 24 24"><path d="M12 1v8M12 15v8M1 12h8M15 12h8"/></svg></b>' : `<b>${los ? "אב"[i] : ""}</b>`;
  if (los || T.mode === "view") e.style.setProperty("--c", i ? "#d9431e" : "#12854a");
  const m = new ml.Marker({ element: e, draggable: true }).setLngLat(T.pts[i]).addTo(map);
  m.on("drag", () => { const p = m.getLngLat(); T.pts[i] = [p.lng, p.lat]; draft(); if (T.mode === "coord") live(); }); m.on("dragend", compute);
  e.addEventListener("click", (ev) => { ev.stopPropagation(); if (T.mode === "poly" && i === 0 && T.pts.length > 2) $("#name")?.focus(); });
  return m;
}
const live = () => { const e = $("#ll"); if (e) e.textContent = G.fmtLatLng(T.pts[0]); };
function sync() { T.marks.forEach((m) => m.remove()); T.marks = T.pts.map((_, i) => marker(i)); draft(); compute(); }
function draft() {
  const p = T.pts, f = [];
  if (T.mode === "poly" && p.length > 2) f.push(feat("Polygon", [[...p, p[0]]]));
  else if (p.length > 1) {
    const r = T.res;
    if (r?.sight && !T.wait && r.sightOf === JSON.stringify(p)) f.push(...sightFeats(r.sight));
    else f.push(feat("LineString", p));
  }
  labelLines("draft", (T.mode === "line" || T.mode === "los") && p.length > 1 ? [p] : []);
  setSrc("draft", f); setSrc("ring", T.mode === "view" && p[0] ? [feat("LineString", G.circle(p[0], S.radius))] : []);
}
function put(p) {
  if (["coord", "point", "view"].includes(T.mode)) T.pts = [p]; else if (T.mode === "los" && T.pts.length === 2) T.pts = [p]; else T.pts.push(p);
  T.res = null; sync();
}
async function compute() {
  const m = T.mode, p = T.pts, tok = ++T.tok; T.err = null; T.res = null; onProg = null;
  const need = { coord: 1, point: 1, view: 1, los: 2, line: 2, poly: 3 }[m];
  if (p.length < need) { T.wait = false; draft(); return render(); }
  T.wait = true; draft(); if (map.getLayer("view")) { map.removeLayer("view"); map.removeSource("view"); } render();
  try {
    let r;
    if (m === "coord" || m === "point") r = { h: await run("height", { p: p[0] }) };
    else if (m === "line") r = await run("profile", { coords: p });
    else if (m === "poly") r = { area: G.ringArea(p), per: G.pathLength([...p, p[0]]) };
    else if (m === "los") r = await run("los", { a: p[0], b: p[1], obs: S.obs, tgt: S.tgt });
    else { onProg = (f) => { const e = $("#prog"); if (e) e.value = f; }; r = await run("viewshed", { p: p[0], radius: S.radius, obs: S.obs, tgt: S.tgt }); }
    if (m === "line" || m === "los") { const of = JSON.stringify(p); r.sight = await run("sight", sightArgs(p)); r.sightOf = of; }
    if (tok !== T.tok) return; T.res = r;
    if (m === "view" && r.png) {
      if (T.url) URL.revokeObjectURL(T.url); T.url = URL.createObjectURL(new Blob([r.png], { type: "image/png" })); r.png = null;
      map.addSource("view", { type: "image", url: T.url, coordinates: r.corners }); map.addLayer({ id: "view", type: "raster", source: "view", paint: { "raster-resampling": "nearest", "raster-fade-duration": 0 } }, "ring");
    }
  } catch (e) { if (tok !== T.tok) return; console.error(e); T.err = DEMFAIL(); }
  T.wait = false; draft(); render();
}

map.on("click", (e) => {
  const p = [e.lngLat.lng, e.lngLat.lat]; if (document.activeElement?.matches("input")) document.activeElement.blur();
  if (T.mode) return put(p);
  if (!ready || panel === "offline") return; const b = 14, q = map.queryRenderedFeatures([[e.point.x - b, e.point.y - b], [e.point.x + b, e.point.y + b]], { layers: ["s-pt", "s-line", "s-fill"] });
  const hit = q.find((f) => f.layer.id === "s-pt") || q[0]; if (hit) openItem(hit.properties.id); else if (panel === "item") setMode(null);
});
const item = () => S.features.find((f) => f.id === T.item);
async function openItem(i, fly) {
  setMode(null); T.item = i; panel = "item"; const f = item(), tok = ++T.tok; T.del = false; render();
  if (fly) { const b = new ml.LngLatBounds(); f.coords.forEach((c) => b.extend(c)); map.fitBounds(b, { padding: { top: 110, bottom: 330, left: 40, right: 70 }, maxZoom: 15.5 }); }
  try { const r = f.type === "point" ? { h: await run("height", { p: f.coords[0] }) } : f.type === "line" ? await run("profile", { coords: f.coords }) : { area: G.ringArea(f.coords), per: G.pathLength([...f.coords, f.coords[0]]) }; if (tok === T.tok) { T.res = r; render(); } } catch { if (tok === T.tok) { T.err = DEMFAIL(); render(); } }
}

// ---------- panels ----------
const head = (t) => `<div class="hd"><h2>${t}</h2><button class="x" data-act="min" aria-expanded="${!mini}" aria-label="${mini ? "הרחבה" : "צמצום"}">${mini ? "▲" : "▼"}</button><button class="x" data-act="close" aria-label="סגירה">✕</button></div>`;
const facts = (a) => `<ul class="facts">${a.map(([k, v]) => `<li><span>${k}</span> <b>${v}</b></li>`).join("")}</ul>`;
const btn = (act, t, c = "", x = "") => `<button class="btn ${c}" data-act="${act}" ${x}>${t}</button>`;
function chart(r, sight) {
  const n = r.d.length, H = 100, adj = (i) => r.h[i] - (sight ? G.drop(r.d[i]) : 0); let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) if (!Number.isNaN(r.h[i])) { lo = Math.min(lo, adj(i)); hi = Math.max(hi, adj(i)); }
  if (!Number.isFinite(lo)) return ""; if (sight && r.eye != null) { hi = Math.max(hi, r.eye, r.end); lo = Math.min(lo, r.eye, r.end); }
  const pad = Math.max((hi - lo) * .08, 2), a = lo - pad, k = H / (hi + pad - a), D = r.d[n - 1] || 1, X = (i) => (r.d[i] / D * 1000).toFixed(1), Y = (v) => (H - (v - a) * k).toFixed(1);
  let p = "", open = false; for (let i = 0; i <= n; i++) { const bad = i === n || Number.isNaN(r.h[i]); if (!bad) { p += open ? `L${X(i)} ${Y(adj(i))}` : `M${X(i)} ${H}L${X(i)} ${Y(adj(i))}`; open = true; } else if (open) { p += `L${X(i - 1)} ${H}Z`; open = false; } }
  const ray = sight && r.eye != null ? `<path class="ray" stroke="var(--${r.status === "blocked" ? "bad" : r.status === "unsure" ? "warn" : "ok"})" d="M0 ${Y(r.eye)}L1000 ${Y(r.end)}"/>` : "";
  return `<div class="chart" id="chart"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="חתך גובה"><path class="ground" d="${p}"/>${ray}</svg><i hidden></i></div><div class="axis"><span>0</span><span id="read">גרור על החתך לפרטים</span><span>${(D / 1000).toFixed(2)} km</span></div>`;
}
const saver = (type) => `<div class="row"><label>שם<input id="name" maxlength="80" value="${esc(T.name ?? `${TITLES[type]} ${S.features.filter((f) => f.type === type).length + 1}`)}"></label><label>שכבה<select id="layer">${S.layers.map((l) => `<option value="${l.id}" ${l.id === S.active ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label></div>`;
const heightsRow = () => `<div class="row"><label>גובה צופה (מ')<input id="obs" type="number" inputmode="decimal" min="0" max="5000" step="0.1" value="${S.obs}"></label><label>גובה מטרה (מ')<input id="tgt" type="number" inputmode="decimal" min="0" max="5000" step="0.1" value="${S.tgt}"></label></div>`;
const mine = () => btn("mine", "המיקום שלי");
const note = "לפי פני הקרקע בלבד, בלי מבנים ועצים.";

const PANELS = {
  tool() {
    const m = T.mode, r = T.res, n = T.pts.length; let h = head(TITLES[m]);
    if (T.err) h += `<p class="bad">${T.err} ${btn("retry", "נסה שוב")}</p>`;
    if (m === "coord") {
      if (n) h += `<div class="big num" id="ll" style="text-align:right">${G.fmtLatLng(T.pts[0])}</div>` + facts([["גובה", T.wait ? "…" : alt(r?.h)]]) + `<div class="row">${btn("copy", "העתקה", "main")}${btn("topoint", "שמירה כנקודה")}</div>`; else h += `<p>${HINT[m]}</p>`;
      h += `<div class="row"><label style="flex:2">מעבר לנ.צ (קו רוחב, קו אורך)<input id="goto" class="num" dir="ltr" placeholder="31.77680, 35.23540" autocomplete="off" enterkeyhint="go"></label>${btn("goto", "מעבר")}</div>${n ? "" : `<div class="row">${mine()}</div>`}`;
    } else if (!n || (m === "los" && n < 2)) h += `<p>${n ? "עכשיו לחץ על המטרה." : HINT[m]}</p>${m === "los" || m === "view" ? heightsRow() : ""}${m === "view" ? radius() : ""}<div class="row">${mine()}</div>`;
    else if (m === "point") h += facts([["נ.צ", num(G.fmtLatLng(T.pts[0]))], ["גובה", T.wait ? "…" : alt(r?.h)]]) + saver("point") + `<div class="row">${btn("save", "שמירה", "main")}</div>`;
    else if (m === "line") {
      if (n < 2) h += "<p>עכשיו לחץ על נקודת הסיום.</p>";
      else { const q = G.inverse(T.pts[0], T.pts[1]); h += facts([["מרחק", len(G.pathLength(T.pts))], ...(n === 2 ? [["אזימוט", deg(q.azi)]] : [["קטעים", num(n - 1)]]), ...(r ? up(r) : [])]) + (r ? chart(r) : T.err ? "" : "<p>מחשב חתך…</p>") + saver("line"); }
      h += `<div class="row">${btn("undo", "ביטול נקודה")}${n > 1 ? btn("save", "שמירה", "main") : ""}</div>`;
    } else if (m === "poly") h += (n > 2 && r ? facts([["שטח", area(r.area)], ["היקף", len(r.per)]]) + saver("poly") : `<p>${n} פינות. צריך לפחות 3.</p>`) + `<div class="row">${btn("undo", "ביטול נקודה")}${n > 2 ? btn("save", "שמירה", "main") : ""}</div>`;
    else if (m === "los") {
      if (r) {
        const s = r.status, t = { visible: ["ok", "יש קו ראייה"], blocked: ["bad", "אין קו ראייה"], unsure: ["warn", "לא ודאי: הקו עובר בשטח בלי נתוני גובה"], nodata: ["warn", "אין נתוני גובה באחת הנקודות"] }[s];
        h += `<div class="big ${t[0]}">${t[1]}</div>` + facts([["מרחק", len(r.dist)], ["אזימוט", deg(r.azi)], ["צופה", alt(r.h0)], ["מטרה", alt(r.h1)], ...(s === "blocked" && r.firstAt ? [["נחסם אחרי", len(r.firstAt.d)], ["חריגה מרבית", `${num(r.over.toFixed(1))} מ'`]] : s === "visible" && Number.isFinite(r.clear) ? [["מרווח מינימלי", `${num(r.clear.toFixed(1))} מ'`]] : [])]) + chart(r, true);
      } else if (T.wait) h += "<p>מחשב…</p>";
      h += heightsRow() + `<div class="row">${btn("swap", "החלפת כיוון")}${btn("keep", "שמירה כקו")}${btn("reset", "חדש")}</div><p style="margin:8px 0 0">${note}</p>`;
    } else {
      if (T.wait) h += `<p>מחשב שטחים נצפים…</p><progress id="prog" max="1" value="0"></progress>`;
      else if (r?.status === "nodata") h += '<p class="warn">אין נתוני גובה בנקודה הזאת.</p>';
      else if (r) h += facts([["נצפה", `${area(r.visible)} (${num(Math.round(r.visible / Math.max(1, r.visible + r.hidden + r.unsure) * 100) + "%")})`], ["גובה הקרקע", alt(r.ground)]]) + `<div class="key"><span><i style="background:#2bd66e"></i>נצפה</span><span><i style="background:#454b54"></i>מוסתר</span>${r.unsure ? '<span><i style="background:#ffbe1e"></i>לא ודאי, מעבר לשטח בלי נתונים</span>' : ""}</div>`;
      if (r?.missing) h += '<p class="warn">גבהים של חלק מהאזור לא נטענו, ולכן התוצאה חלקית.</p>';
      h += radius() + heightsRow() + `<div class="row">${btn("keep", "שמירת נקודת התצפית")}</div><p style="margin:8px 0 0">${note}</p>`;
    }
    return h;
  },
  item() {
    const f = item(), r = T.res, l = layerOf(f.layer); let h = head(esc(f.name));
    h += facts([...(f.type === "point" ? [["נ.צ", num(G.fmtLatLng(f.coords[0]))], ["גובה", r ? alt(r.h) : "…"]] : f.type === "line" ? [["מרחק", len(G.pathLength(f.coords))], ...(f.coords.length === 2 ? [["אזימוט", deg(G.inverse(...f.coords).azi)]] : []), ...(r ? up(r) : [])] : r ? [["שטח", area(r.area)], ["היקף", len(r.per)]] : [])]);
    if (T.err) h += `<p class="bad">${T.err}</p>`; if (f.type === "line" && r) h += chart(r);
    return h + `<div class="row"><label>שם<input id="iname" maxlength="80" value="${esc(f.name)}"></label><label>שכבה<select id="ilayer">${S.layers.map((x) => `<option value="${x.id}" ${x === l ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label></div>
      <div class="row">${f.type === "point" ? btn("from", "שטחים נצפים", "", 'data-v="view"') + btn("from", "קו ראייה", "", 'data-v="los"') : ""}${f.type === "point" ? btn("copyitem", "העתקת נ.צ") : ""}${btn("edit", "הזזה")}${btn("del", T.del ? "למחוק?" : "מחיקה", "del")}</div>`;
  },
  layers() {
    const exp = S.features.length;
    return head("שכבות וקבצים") + `<ul class="list">${S.layers.map((l) => { const fs = S.features.filter((f) => f.layer === l.id), o = T.open === l.id; return `<li><div class="li"><input type="checkbox" data-lay="${l.id}" ${l.on ? "checked" : ""} aria-label="הצגת ${esc(l.name)}"><span class="sw" style="background:${l.color}"></span><button class="t" data-act="lopen" data-v="${l.id}" aria-expanded="${o}">${esc(l.name)} <small>${num(fs.length)}</small></button></div>${o ? `
      <label>שם השכבה<input data-lname="${l.id}" maxlength="60" value="${esc(l.name)}"></label><div class="sws">${COLORS.map((c) => `<button class="sw" data-act="lcolor" data-v="${c}" style="background:${c}" aria-label="צבע" aria-pressed="${c === l.color}"></button>`).join("")}</div>
      ${fs.slice(0, 200).map((f) => `<div class="li"><button class="t" data-act="item" data-v="${f.id}">${esc(f.name)} <small>${TITLES[f.type]}</small></button></div>`).join("")}${fs.length > 200 ? `<p>ועוד ${fs.length - 200}</p>` : ""}
      <div class="row">${S.layers.length > 1 ? btn("ldel", T.del ? `למחוק עם ${fs.length} פריטים?` : "מחיקת השכבה", "del") : ""}</div>` : ""}</li>`; }).join("")}</ul>
      <div class="row">${btn("ladd", "שכבה חדשה")}${btn("import", "ייבוא KML או GPX")}</div><div class="row">${btn("export", "ייצוא KML", "", `data-v="kml" ${exp ? "" : "disabled"}`)}${btn("export", "ייצוא GPX", "", `data-v="gpx" ${exp ? "" : "disabled"}`)}</div>`;
  },
  offline() {
    return head("הורדת אזור") + (busy ? `<p>${esc(busy.name)}: ${num(Math.round(busy.done / busy.all * 100) + "%")}. השאר את האפליקציה פתוחה.</p><progress max="${busy.all}" value="${busy.done}"></progress><div class="row">${btn("dlstop", "עצירה")}</div>`
      : `<p>הזז את המפה כך שהאזור יהיה בתוך המסגרת. נשמרים גבהים, מפה טופוגרפית ולוויין גס.</p><p id="est">…</p><div class="row"><label style="flex:2">שם<input id="aname" maxlength="50" value="אזור ${S.areas.length + 1}"></label>${btn("dl", "הורדה", "main", 'id="dl"')}</div>`)
      + (S.areas.length ? `<ul class="list">${S.areas.map((a) => `<li><div class="li"><button class="t" data-act="agoto" data-v="${a.id}">${esc(a.name)} <small>${num((a.bytes / 1e6).toFixed(1) + " MB")}${a.fail ? " · חלקי" : ""}</small></button>${a.fail && !busy ? btn("aretry", "השלמה", "", `data-v="${a.id}"`) : ""}${busy ? "" : btn("adel", "מחיקה", "del", `data-v="${a.id}"`)}</div></li>`).join("")}</ul>` : "");
  },
  settings() {
    return head("הגדרות") + `<label class="chk"><input type="checkbox" id="labels" ${S.labels ? "checked" : ""}>שמות ודרכים מעל התצלום</label>
      <div class="row"><label>תצלום חד<select id="prov"><option value="">בלי (לוויין גס, 10 מ')</option><option value="maptiler" ${S.provider === "maptiler" ? "selected" : ""}>MapTiler</option><option value="arcgis" ${S.provider === "arcgis" ? "selected" : ""}>ArcGIS (Esri)</option></select></label></div>
      <div class="row"><label style="flex:2">מפתח API של הספק<input id="key" class="num" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(S.apiKey)}"></label>${btn("setkey", "שמירה", "main")}</div>
      <p>המפתח נשמר רק במכשיר הזה. התצלום החד לא נשמר לאופליין.</p><p id="deminfo"></p>`;
  },
};
const up = (r) => [["עלייה", alt(r.up)], ["ירידה", alt(r.down)], ["נמוך/גבוה", Number.isFinite(r.min) ? num(`${Math.round(r.min)} / ${Math.round(r.max)}`) : "אין נתון"]];
const rad = (m) => num((m / 1000).toFixed(m % 1000 ? 1 : 0));
const radius = () => `<label><span>רדיוס: <b><span id="rv">${rad(S.radius)}</span> ק"מ</b></span><input id="radius" type="range" min="0.5" max="20" step="0.5" value="${S.radius / 1000}"></label>`;
function render() {
  sheet.hidden = !panel; if (!panel) return; const keep = document.activeElement?.id, top = sheet.scrollTop, val = keep && $("#" + keep)?.value;
  sheet.innerHTML = PANELS[panel](); sheet.classList.toggle("mini", mini); sheet.scrollTop = sheet.dataset.p === panel + T.mode ? top : 0; sheet.dataset.p = panel + T.mode;
  if (keep && sheet.querySelector("#" + keep)) { const e = $("#" + keep); e.focus({ preventScroll: true }); if (e.type === "text") e.value = val; }
  if (panel === "offline") { frame(); if (!busy) estimate(); }
  if (panel === "settings") getDemIndex().then((j) => { const e = $("#deminfo"); if (e) e.innerHTML = `מודל גבהים: ${num(j.tiles.length)} אריחים, גרסה ${num(esc(j.version))}.`; }, () => { const e = $("#deminfo"); if (e) e.textContent = "מודל הגבהים לא נטען."; });
}

// ---------- offline ----------
function frame() {
  const f = $("#frame"), b = innerHeight - $("#dock").getBoundingClientRect().top; f.hidden = !!busy;
  f.style.inset = `${header()}px 70px ${b + 14}px 14px`; f.style.minHeight = "90px";
}
const header = () => $("header").getBoundingClientRect().bottom + 10;
function frameBox() { const r = $("#frame").getBoundingClientRect(), a = map.unproject([r.left, r.top]), b = map.unproject([r.right, r.bottom]); return [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)]; }
async function tileList(box) {
  const out = [];
  // one extra ring of height tiles: contours need neighbours, and a viewshed near the edge needs ground around it
  for (let z = 7; z <= DEM_MAX; z++) for (const [, x, y] of G.tilesIn(grow(box, 360 / 2 ** z), z)) if (await demExists(z, x, y)) out.push(["dem", z, x, y]);
  for (let z = 6; z <= SAT_MAX; z++) for (const t of G.tilesIn(box, z)) out.push(["sat", ...t]);
  for (let z = 6; z <= VEC_MAX; z++) for (const t of G.tilesIn(box, z)) out.push(["vec", ...t]);
  return out;
}
const grow = (b, d) => [b[0] - d, b[1] - d, b[2] + d, b[3] + d], KB = { dem: 130, sat: 18, vec: 45 }, LIMIT = 6000;
let est = 0;
async function estimate() {
  const me = ++est, box = frameBox(), w = G.inverse([box[0], box[1]], [box[2], box[1]]).dist, h = G.inverse([box[0], box[1]], [box[0], box[3]]).dist; let e = $("#est"), t;
  if (w > 200000) { if (e) e.textContent = "האזור גדול מדי. התקרב."; $("#dl") && ($("#dl").disabled = true); return; }
  try { t = await tileList(box); } catch { if (me === est && $("#est")) { $("#est").textContent = DEMFAIL(); $("#dl").disabled = true; } return; }
  if (me !== est || !(e = $("#est"))) return; const big = t.length > LIMIT;
  e.innerHTML = big ? "האזור גדול מדי. התקרב." : `${num((w / 1000).toFixed(0) + " × " + (h / 1000).toFixed(0))} ק"מ, בערך ${num(Math.ceil(t.reduce((s, x) => s + KB[x[0]], 0) / 1000) + " MB")}.`; $("#dl").disabled = big;
}
async function download(a) {
  const list = await tileList(a.box), c = await caches.open(SAVED); busy = { name: a.name, all: list.length, done: 0, stop: new AbortController() };
  navigator.storage?.persist?.().catch(() => {}); let i = 0, last = 0; a.fail = 0; a.bytes = 0; if (!S.areas.includes(a)) S.areas.push(a); save(); render();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < list.length) {
      const [k, z, x, y] = list[i++], u = key(k, z, x, y);
      try {
        let hit = await c.match(u), buf;
        if (hit) buf = await hit.arrayBuffer();
        else { let r; for (let n = 0; ; n++) try { r = await remote(k, z, x, y, busy.stop.signal); break; } catch (e) { if (n === 2 || busy.stop.signal.aborted) throw e; await new Promise((s) => setTimeout(s, 600 * 2 ** n)); }
          buf = r ? await r.arrayBuffer() : new ArrayBuffer(0); if (r || k === "vec") await c.put(u, new Response(buf)); }
        a.bytes += buf.byteLength;
      } catch (e) { a.fail++; if (e.name === "QuotaExceededError") { a.quota = true; i = list.length; } }
      busy.done++; if (Date.now() - last > 250) { last = Date.now(); if (panel === "offline") render(); }
    }
  }));
  busy = null; save(); toast(a.quota ? "נגמר המקום הפנוי בדפדפן." : a.fail ? `ההורדה חלקית: ${a.fail} אריחים חסרים.` : `${a.name} נשמר ויעבוד בלי קליטה.`, 5000); delete a.quota; if (panel === "offline") render();
}
async function removeArea(a) {
  const keep = new Set(); for (const o of S.areas) if (o !== a) for (const t of await tileList(o.box)) keep.add(key(...t));
  const c = await caches.open(SAVED); for (const t of await tileList(a.box)) { const u = key(...t); if (!keep.has(u)) await c.delete(u); }
  S.areas = S.areas.filter((o) => o !== a); save(); render();
}

// ---------- gps ----------
const gps = { id: null, follow: false, pos: null, mark: null, want: null };
const gpsBtn = () => { $("#gps").dataset.s = gps.id == null ? "" : !gps.pos ? "wait" : gps.follow ? "follow" : "on"; };
// Heading from the phone's compass. iOS asks for permission, and only straight after a tap.
function compass() {
  const O = window.DeviceOrientationEvent; if (!O || gps.comp) return;
  const on = () => { if (gps.comp) return; gps.comp = true; addEventListener("deviceorientation", (e) => {
    if (!(e.webkitCompassHeading >= 0) || e.webkitCompassAccuracy < 0) return;
    gps.dir = (e.webkitCompassHeading + (screen.orientation?.angle ?? window.orientation ?? 0) + 360) % 360;
    if (!gps.raf) gps.raf = requestAnimationFrame(() => { gps.raf = 0; aim(); });
  }); };
  if (O.requestPermission) O.requestPermission().then((r) => r === "granted" ? on() : toast("בלי הרשאת תנועה וכיוון אי אפשר להציג לאן אתה מסתכל.", 5000)).catch(() => {}); else on();
}
function aim() { if (gps.mark && gps.dir != null) { gps.mark.setRotation(gps.dir); gps.mark.getElement().classList.add("dir"); } }
function startGps() {
  if (!navigator.geolocation) return toast("המכשיר לא מספק מיקום.");
  gps.follow = true;
  compass();
  if (gps.id != null) { if (gps.pos) center(); return gpsBtn(); }
  gps.id = navigator.geolocation.watchPosition(({ coords: c }) => {
    const first = !gps.pos; gps.pos = [c.longitude, c.latitude]; gps.acc = c.accuracy;
    if (!gps.mark) { const e = document.createElement("div"); e.className = "me"; e.innerHTML = '<svg class="arrow" viewBox="0 0 56 56"><path d="M28 5 46 47 28 38 10 47z"/></svg><svg class="spot" viewBox="0 0 56 56"><circle cx="28" cy="28" r="11"/></svg>'; gps.mark = new ml.Marker({ element: e, rotationAlignment: "map", pitchAlignment: "viewport", opacityWhenCovered: "1" }).setLngLat(gps.pos).addTo(map); aim(); } else gps.mark.setLngLat(gps.pos);
    if (ready) setSrc("gps", [feat("Polygon", [G.circle(gps.pos, c.accuracy)])]);
    if (gps.want) { const w = gps.want; gps.want = null; w(); } if (gps.follow) center(first); if (first) toast(`דיוק המיקום: כ-${Math.round(c.accuracy)} מ'`); gpsBtn();
  }, (e) => { gps.want = null; if (e.code === 1) { stopGps(); toast("אין הרשאת מיקום. אפשר לאשר בהגדרות iOS, פרטיות, שירותי מיקום.", 6000); } else if (!gps.pos) toast("מחפש מיקום…"); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  gpsBtn();
}
function stopGps() { navigator.geolocation.clearWatch(gps.id); gps.id = null; gps.follow = false; gps.pos = null; gps.mark?.remove(); gps.mark = null; setSrc("gps", []); gpsBtn(); }
const center = (z) => map.easeTo({ center: gps.pos, offset: [0, panel ? -innerHeight * .2 : 0], ...(z && map.getZoom() < 14 ? { zoom: 15 } : {}), duration: 600 });

function setDim(v) { dim = v; if (v === "3") { map.setTerrain({ source: "dem", exaggeration: 1 }); map.easeTo({ pitch: 62, duration: 700 }); } else { map.easeTo({ pitch: 0, duration: 500 }); map.once("moveend", () => dim === "2" && map.setTerrain(null)); } show(); }
const copy = (p) => navigator.clipboard.writeText(G.fmtLatLng(p)).then(() => toast("הנ.צ הועתק"), () => toast("ההעתקה נחסמה. סמן את הנ.צ והעתק ידנית."));
function store(type, nm, coords) { const f = T.edit ? S.features.find((x) => x.id === T.edit) : { id: id() }; Object.assign(f, { type, name: nm.trim() || TITLES[type], coords: coords.map((c) => c.map((v) => +v.toFixed(7))), layer: $("#layer")?.value || S.active }); if (!T.edit) S.features.push(f); S.active = f.layer; layerOf(f.layer).on = true; save(); return f; }
async function share(textBody, file, mime) {
  const f = new File([textBody], file, { type: mime });
  if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
function pickFile() {
  const i = document.createElement("input"); i.type = "file"; i.multiple = true;
  i.onchange = async () => { const b = new ml.LngLatBounds(); let n = 0;
    for (const f of i.files) try { const r = parseFile(await f.arrayBuffer(), f.name), l = { id: id(), name: f.name.replace(/\.\w+$/, ""), color: r.color || COLORS[S.layers.length % 6], on: true }; S.layers.push(l); for (const x of r.features) { S.features.push({ id: id(), layer: l.id, ...x }); x.coords.forEach((c) => b.extend(c)); n++; } } catch (e) { toast(`${f.name}: ${e.message}`, 5000); }
    if (n) { save(); drawSaved(); render(); map.fitBounds(b, { padding: { top: 110, bottom: 330, left: 40, right: 70 }, maxZoom: 15 }); toast(`יובאו ${n} פריטים`); } };
  i.click();
}

const ACT = {
  min: () => { mini = !mini; render(); },
  base(v) { S.base = v; save(); show(); }, dim: setDim, open: openPanel, close() { T.name = null; setMode(null); },
  north() { map.easeTo({ bearing: 0, duration: 300 }); }, gps() { gps.id != null && gps.follow ? stopGps() : startGps(); },
  mine() { const go = () => { const p = gps.pos.slice(); map.easeTo({ center: p, zoom: Math.max(map.getZoom(), 13), offset: [0, -innerHeight * .2] }); put(p); }; if (gps.pos) go(); else { gps.want = go; startGps(); toast("מחפש מיקום…"); } },
  copy() { copy(T.pts[0]); }, copyitem() { copy(item().coords[0]); },
  goto() { const p = G.parseLatLng($("#goto").value); if (!p) return toast("צריך קו רוחב ואז קו אורך, למשל 31.77680, 35.23540"); $("#goto").value = ""; $("#goto").blur(); map.easeTo({ center: p, zoom: Math.max(map.getZoom(), 14), offset: [0, -innerHeight * .2] }); put(p); },
  topoint() { const p = T.pts[0]; setMode("point"); put(p); }, retry() { compute(); }, reset() { setMode(T.mode); },
  undo() { T.pts.pop(); T.res = null; sync(); }, swap() { T.pts.reverse(); T.res = null; sync(); },
  save() { const f = store(T.mode, $("#name").value, T.pts); T.name = null; setMode(null); drawSaved(); toast(`${f.name} נשמר`); },
  keep() { const los = T.mode === "los", t = los ? "line" : "point", n = S.features.filter((f) => f.type === t).length + 1, f = store(t, los ? `קו ראייה ${n}` : `תצפית ${n}`, T.pts); drawSaved(); toast(`${f.name} נשמר`); },
  item(v) { openItem(v, true); }, from(v) { const p = item().coords[0]; setMode(v); put(p); },
  edit() { const f = item(); setMode(f.type); T.edit = f.id; T.name = f.name; S.active = f.layer; T.pts = f.coords.map((c) => c.slice()); drawSaved(); sync(); toast("גרור את הנקודות ואז שמור"); },
  del() { if (!T.del) { T.del = true; return render(); } S.features = S.features.filter((f) => f.id !== T.item); save(); setMode(null); drawSaved(); },
  lopen(v) { T.open = T.open === v ? null : v; T.del = false; render(); }, lcolor(v) { layerOf(T.open).color = v; save(); drawSaved(); render(); },
  ladd() { const l = { id: id(), name: `שכבה ${S.layers.length + 1}`, color: COLORS[S.layers.length % 6], on: true }; S.layers.push(l); S.active = T.open = l.id; save(); render(); },
  ldel() { if (!T.del) { T.del = true; return render(); } S.features = S.features.filter((f) => f.layer !== T.open); S.layers = S.layers.filter((l) => l.id !== T.open); S.active = S.layers[0].id; T.open = null; T.del = false; save(); drawSaved(); render(); },
  import: pickFile, export(v) { v === "kml" ? share(toKML(S.layers, S.features), "field-map.kml", "application/vnd.google-earth.kml+xml") : share(toGPX(S.features), "field-map.gpx", "application/gpx+xml"); },
  dl() { download({ id: id(), name: $("#aname").value.trim() || "אזור", box: frameBox(), bytes: 0 }).catch(() => { busy = null; toast(DEMFAIL()); render(); }); }, dlstop() { busy?.stop.abort(); },
  aretry(v) { download(S.areas.find((a) => a.id === v)); }, adel(v) { removeArea(S.areas.find((a) => a.id === v)).catch(() => toast(DEMFAIL())); },
  agoto(v) { const b = S.areas.find((a) => a.id === v).box; map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 110, bottom: 330, left: 20, right: 70 } }); },
  setkey() { S.provider = $("#prov").value; S.apiKey = $("#key").value.trim(); save(); sharp(); toast(S.provider && S.apiKey ? "התצלום החד הופעל" : "מוצג לוויין גס"); },
};
document.addEventListener("click", (e) => { const t = e.target.closest("[data-tool]"), a = e.target.closest("[data-act]"); if (t) { T.name = null; setMode(T.mode === t.dataset.tool ? null : t.dataset.tool); } else if (a && !a.disabled) { if (!ready && a.dataset.act !== "close") return; ACT[a.dataset.act](a.dataset.v); } });
sheet.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "goto") ACT.goto(); else if (e.key === "Enter" && e.target.matches("input")) e.target.blur(); });
sheet.addEventListener("input", (e) => { if (e.target.id === "radius") { S.radius = e.target.value * 1000; $("#rv").innerHTML = rad(S.radius); draft(); } if (e.target.id === "name") T.name = e.target.value; });
sheet.addEventListener("change", (e) => {
  const t = e.target, v = t.value;
  if (t.id === "obs" || t.id === "tgt") { const n = parseFloat(v); S[t.id] = Number.isFinite(n) ? Math.max(0, Math.min(5000, n)) : 1.7; t.value = S[t.id]; save(); drawSaved(); if (T.pts.length) compute(); }
  else if (t.id === "radius") { save(); if (T.pts.length) compute(); }
  else if (t.id === "layer") { S.active = v; save(); } else if (t.id === "labels") { S.labels = t.checked; save(); show(); }
  else if (t.id === "iname") { item().name = v.trim() || item().name; save(); drawSaved(); render(); } else if (t.id === "ilayer") { item().layer = v; save(); drawSaved(); }
  else if (t.dataset.lay) { layerOf(t.dataset.lay).on = t.checked; save(); drawSaved(); } else if (t.dataset.lname) { const l = layerOf(t.dataset.lname); l.name = v.trim() || l.name; save(); render(); }
});
const scrubAt = (e) => {
  const c = e.target.closest("#chart"), r = T.res; if (!c || !r?.pos) return; const b = c.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), D = r.d.at(-1); let i = r.d.findIndex((d) => d >= f * D); if (i < 0) i = r.d.length - 1;
  const l = c.querySelector("i"); l.hidden = false; l.style.left = f * 100 + "%"; $("#read").textContent = `${(r.d[i] / 1000).toFixed(2)} km · ${Number.isNaN(r.h[i]) ? "—" : Math.round(r.h[i]) + " m"}`;
  if (!scrub) { const e2 = document.createElement("div"); e2.className = "pin sm"; e2.style.setProperty("--c", "#111"); e2.innerHTML = "<b></b>"; scrub = new ml.Marker({ element: e2 }); } scrub.setLngLat(r.pos[i]).addTo(map);
};
sheet.addEventListener("pointerdown", scrubAt); sheet.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "mouse") scrubAt(e); });
addEventListener("offline", () => toast("אין קליטה. עובדים מאזורים שהורדת."));
addEventListener("resize", () => panel === "offline" && frame());
if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(console.warn);
show(); globalThis.__app = { map, T, S };
