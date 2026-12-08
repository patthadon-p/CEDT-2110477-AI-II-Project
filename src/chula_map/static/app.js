// Map data uses pixels of the full campus poster (x east, y south). Leaflet's
// CRS.Simple has y pointing up, so every point is converted with
// toLatLng([x, y]) -> [-y, x]. The background is a crop of that poster whose
// top-left corner sits at (meta.imageOffsetX, meta.imageOffsetY).
const toLatLng = ([x, y]) => [-y, x];

const map = L.map("map", { crs: L.CRS.Simple, minZoom: -2, maxZoom: 3, zoomSnap: 0.25 });

const NODE_STYLE = {
  gate: { radius: 6, color: "#2b8a3e", weight: 3, fillOpacity: 1 },
  transit: { radius: 7, color: "#1c7ed6", weight: 3, fillOpacity: 1 },
};

const BUILDING_STYLE = { weight: 2, fillOpacity: 0.1 };
const BUILDING_HOVER_STYLE = { weight: 3, fillOpacity: 0.45 };

function buildingPopup(b, categories) {
  const color = categories[b.category] ?? "#999";
  return `
    <div class="popup">
      <div class="popup-title">${b.name}</div>
      ${b.nameTh ? `<div class="popup-th">${b.nameTh}</div>` : ""}
      <div><span class="swatch" style="background:${color}"></span>${b.category}</div>
      <div>ID: ${b.id} &middot; Floors: ${b.floors}</div>
    </div>`;
}

async function loadMap() {
  const data = await (await fetch("/api/map")).json();
  const { meta } = data;
  const nodes = Object.fromEntries(data.nodes.map((n) => [n.id, n]));

  const ox = meta.imageOffsetX ?? 0;
  const oy = meta.imageOffsetY ?? 0;
  const imageBounds = L.latLngBounds(
    toLatLng([ox, oy]),
    toLatLng([ox + meta.imageWidth, oy + meta.imageHeight]),
  );
  L.imageOverlay(meta.image, imageBounds).addTo(map);
  map.setMaxBounds(imageBounds.pad(0.1));

  const layers = {
    Roads: L.layerGroup(),
    Walkways: L.layerGroup(),
    Buildings: L.layerGroup(),
    "Gates & transit": L.layerGroup(),
  };

  for (const r of data.roads) {
    L.polyline(r.points.map(toLatLng), {
      color: "#495057",
      weight: 3,
      opacity: 0.6,
      interactive: false,
    }).addTo(layers.Roads);
  }

  for (const e of data.edges) {
    const a = nodes[e.from];
    const b = nodes[e.to];
    L.polyline([toLatLng([a.x, a.y]), toLatLng([b.x, b.y])], {
      color: e.kind === "crossing" ? "#f59f00" : "#c92a2a",
      weight: 2,
      opacity: 0.7,
      dashArray: e.kind === "entrance" ? "2 4" : null,
    })
      .bindTooltip(`${e.from} ↔ ${e.to}: ${e.distanceM} m (${e.kind})`, { sticky: true })
      .addTo(layers.Walkways);
  }

  // Building x/y is the footprint center; w spans x, d spans y.
  for (const b of data.buildings) {
    const bounds = [toLatLng([b.x - b.w / 2, b.y - b.d / 2]), toLatLng([b.x + b.w / 2, b.y + b.d / 2])];
    const rect = L.rectangle(bounds, { ...BUILDING_STYLE, color: data.categories[b.category] ?? "#999" })
      .bindTooltip(b.name)
      .bindPopup(buildingPopup(b, data.categories))
      .addTo(layers.Buildings);
    rect.on("mouseover", () => rect.setStyle(BUILDING_HOVER_STYLE));
    rect.on("mouseout", () => rect.setStyle(BUILDING_STYLE));
  }

  for (const n of data.nodes) {
    const style = NODE_STYLE[n.type];
    if (!style) continue;
    L.circleMarker(toLatLng([n.x, n.y]), style).bindTooltip(n.name).addTo(layers["Gates & transit"]);
  }

  // Roads are already visible on the background image, so they start hidden.
  for (const [name, layer] of Object.entries(layers)) {
    if (name !== "Roads") layer.addTo(map);
  }
  L.control.layers(null, layers, { collapsed: false }).addTo(map);

  map.fitBounds(imageBounds);
}

loadMap();
