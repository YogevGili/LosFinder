import contour from "../vendor/maplibre-contour.mjs";
import { decodeRGB } from "./png.js";
import { load } from "./tiles.js";
const F = ["Noto Sans Regular"], B = ["Noto Sans Bold"];
const name = ["coalesce", ["get", "name:he"], ["get", "name"]];

const src = new contour.DemSource({ url: "{z}/{x}/{y}", encoding: "terrarium", maxzoom: 13, worker: false });
src.manager = new contour.LocalDemManager({
  demUrlPattern: "{z}/{x}/{y}", cacheSize: 60, encoding: "terrarium", maxzoom: 13, timeoutMs: 20000,
  getTile: async (u, ac) => { const [z, x, y] = u.split("/").map(Number); try { return { data: new Blob([await load("dem", z, x, y, ac.signal)]) }; } catch (e) { if (ac.signal.aborted || navigator.onLine) throw e; return { data: new Blob([]) }; } }, // offline: an unsaved neighbour must not blank the saved tile
  decodeImage: async (blob) => {
    if (!blob.size) return { width: 512, height: 512, data: new Float32Array(512 * 512).fill(NaN) };
    const { w, h, px } = decodeRGB(await blob.arrayBuffer()), data = new Float32Array(w * h);
    for (let i = 0, j = 0; i < data.length; i++, j += 3) data[i] = px[j + 2] === 1 ? NaN : px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768;
    return { width: w, height: h, data };
  },
});

export function setup(maplibre) {
  src.setupMaplibre(maplibre);
  maplibre.addProtocol("il", async ({ url }, ac) => {
    const [kind, z, x, y] = url.slice(5).split("/"), data = await load(kind, +z, +x, +y, ac.signal);
    if (kind === "sat" && !data.byteLength) throw new Error("no imagery");
    return { data };
  });
}
const road = (c, w) => ({ "line-color": c, "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 8, w * .25, 13, w, 17, w * 4.5] });
const cls = (...v) => ["match", ["get", "class"], v, true, false];
const topo = { group: "topo" }, over = { group: "over" };
const label = (id, layer, filter, meta, layout, color = "#2b2a26", halo = "#fbfaf5") => ({ id, type: "symbol", source: "vec", "source-layer": layer, filter, metadata: meta,
  layout: { "text-field": name, "text-font": F, "text-size": 12, "text-max-width": 7, ...layout }, paint: { "text-color": color, "text-halo-color": halo, "text-halo-width": 1.6 } });
const places = (sfx, meta, c, h) => [
  label("village" + sfx, "place", cls("village", "hamlet", "suburb", "neighbourhood", "quarter"), meta, { "text-size": 12.5 }, c, h),
  label("town" + sfx, "place", cls("city", "town"), meta, { "text-font": B, "text-size": ["interpolate", ["linear"], ["zoom"], 7, 12, 13, 18], "symbol-sort-key": ["coalesce", ["get", "rank"], 20] }, c, h),
];

export const style = () => ({
  version: 8,
  sources: {
    sat: { type: "raster", tiles: ["il://sat/{z}/{x}/{y}"], tileSize: 256, maxzoom: 14, attribution: '<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025), CC BY-NC-SA 4.0' },
    vec: { type: "vector", tiles: ["il://vec/{z}/{x}/{y}"], maxzoom: 14, attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © OpenMapTiles, © OpenStreetMap contributors' },
    dem: { type: "raster-dem", tiles: ["il://dem/{z}/{x}/{y}"], tileSize: 512, minzoom: 7, maxzoom: 13, encoding: "terrarium", attribution: 'גבהים: המרכז למיפוי ישראל, עיבוד <a href="https://omap.org.il" target="_blank" rel="noopener">מפה לעם</a>' },
    shade: { type: "raster-dem", tiles: ["il://dem/{z}/{x}/{y}"], tileSize: 512, minzoom: 7, maxzoom: 13, encoding: "terrarium" },
    contour: { type: "vector", minzoom: 9, maxzoom: 15, tiles: [src.contourProtocolUrl({ thresholds: { 9: [100, 500], 11: [50, 250], 12: [20, 100], 14: [10, 50], 15: [5, 25] }, elevationKey: "ele", levelKey: "level", contourLayer: "contours", overzoom: 1 })] },
  },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#efece0" } },
    { id: "sat", type: "raster", source: "sat", metadata: { group: "air" } },
    { id: "air-top", type: "background", metadata: { group: "none" }, layout: { visibility: "none" } },
    { id: "wood", type: "fill", source: "vec", "source-layer": "landcover", metadata: topo, filter: cls("wood"), paint: { "fill-color": "#c3d6a6", "fill-opacity": .75 } },
    { id: "grass", type: "fill", source: "vec", "source-layer": "landcover", metadata: topo, filter: cls("grass", "farmland"), paint: { "fill-color": "#e3e5bf", "fill-opacity": .6 } },
    { id: "sand", type: "fill", source: "vec", "source-layer": "landcover", metadata: topo, filter: cls("sand"), paint: { "fill-color": "#f3e4b8", "fill-opacity": .7 } },
    { id: "built", type: "fill", source: "vec", "source-layer": "landuse", metadata: topo, filter: cls("residential", "industrial", "commercial"), paint: { "fill-color": "#dfd6cc", "fill-opacity": .7 } },
    { id: "shade", type: "hillshade", source: "shade", metadata: topo, paint: { "hillshade-exaggeration": .45, "hillshade-shadow-color": "#5b4a3a", "hillshade-highlight-color": "#fffdf2" } },
    { id: "water", type: "fill", source: "vec", "source-layer": "water", metadata: topo, paint: { "fill-color": "#a9cfe3" } },
    { id: "stream", type: "line", source: "vec", "source-layer": "waterway", metadata: topo, paint: { "line-color": "#4f93b8", "line-width": ["interpolate", ["linear"], ["zoom"], 9, .4, 15, 1.8] } },
    { id: "contour", type: "line", source: "contour", "source-layer": "contours", metadata: topo, paint: { "line-color": "#a4622d", "line-opacity": .75, "line-width": ["match", ["get", "level"], 1, 1.3, .55] } },
    { id: "bld", type: "fill", source: "vec", "source-layer": "building", minzoom: 13.5, metadata: topo, paint: { "fill-color": "#b9aca0" } },
    { id: "path", type: "line", source: "vec", "source-layer": "transportation", minzoom: 12, metadata: topo, filter: cls("path", "track"), paint: { "line-color": "#4a4038", "line-width": 1.2, "line-dasharray": [3, 2] } },
    { id: "minor", type: "line", source: "vec", "source-layer": "transportation", minzoom: 11.5, metadata: topo, filter: cls("minor", "service"), paint: road("#ffffff", 1.2) },
    { id: "major-c", type: "line", source: "vec", "source-layer": "transportation", metadata: topo, filter: cls("motorway", "trunk", "primary", "secondary", "tertiary"), paint: road("#8a4b2a", 3) },
    { id: "major", type: "line", source: "vec", "source-layer": "transportation", metadata: topo, filter: cls("motorway", "trunk", "primary", "secondary", "tertiary"), paint: { ...road("#f4b45f", 2), "line-color": ["match", ["get", "class"], ["motorway", "trunk"], "#e0714a", ["primary"], "#f0a24f", "#f8d98a"] } },
    { id: "o-road", type: "line", source: "vec", "source-layer": "transportation", metadata: over, filter: cls("motorway", "trunk", "primary", "secondary", "tertiary"), paint: { ...road("#ffe9a8", 1.3), "line-opacity": .7 } },
    { id: "o-path", type: "line", source: "vec", "source-layer": "transportation", minzoom: 13, metadata: over, filter: cls("path", "track"), paint: { "line-color": "#fff", "line-opacity": .6, "line-width": 1.1, "line-dasharray": [3, 2] } },
    { id: "border", type: "line", source: "vec", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": "#7b2d5b", "line-width": 1.4, "line-dasharray": [4, 2, 1, 2] } },
    { id: "contour-t", type: "symbol", source: "contour", "source-layer": "contours", minzoom: 12, metadata: topo, filter: ["==", ["get", "level"], 1], layout: { "symbol-placement": "line", "text-field": ["to-string", ["get", "ele"]], "text-font": F, "text-size": 10.5 }, paint: { "text-color": "#7d4519", "text-halo-color": "#fbfaf5", "text-halo-width": 1.4 } },
    label("peak", "mountain_peak", ["has", "name"], topo, { "text-field": ["format", "▲ ", { "font-scale": .8 }, name, {}], "text-size": 11.5 }, "#5a3414"),
    label("peak-o", "mountain_peak", ["has", "name"], over, { "text-field": ["format", "▲ ", { "font-scale": .8 }, name, {}], "text-size": 11.5 }, "#fff", "#1b221f"),
    ...places("", topo), ...places("-o", over, "#fff", "#1b221f"),
  ],
});
