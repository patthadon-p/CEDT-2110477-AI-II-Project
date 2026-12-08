// Map data uses source-image pixels (x east, y south). Leaflet's CRS.Simple has
// y pointing up, so every point is converted with toLatLng([x, y]) -> [-y, x].
const toLatLng = ([x, y]) => [-y, x];

const map = L.map("map", { crs: L.CRS.Simple, minZoom: -2, maxZoom: 3, zoomSnap: 0.25 });

const NODE_STYLE = {
  gate: { radius: 5, color: "#2b8a3e", fillOpacity: 1 },
  transit: { radius: 7, color: "#1c7ed6", fillOpacity: 1 },
};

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
  const nodes = Object.fromEntries(data.nodes.map((n) => [n.id, n]));

  const layers = {
    Roads: L.layerGroup(),
    Walkways: L.layerGroup(),
    Buildings: L.layerGroup(),
    "Gates & transit": L.layerGroup(),
  };

  for (const r of data.roads) {
    L.polyline(r.points.map(toLatLng), {
      color: "#ced4da",
      weight: r.width / 4,
      interactive: false,
    }).addTo(layers.Roads);
  }

  for (const e of data.edges) {
    const a = nodes[e.from];
    const b = nodes[e.to];
    L.polyline([toLatLng([a.x, a.y]), toLatLng([b.x, b.y])], {
      color: e.kind === "crossing" ? "#f59f00" : "#868e96",
      weight: 2,
      dashArray: e.kind === "entrance" ? "2 4" : null,
    })
      .bindTooltip(`${e.from} ↔ ${e.to}: ${e.distanceM} m (${e.kind})`, { sticky: true })
      .addTo(layers.Walkways);
  }

  // Building x/y is the footprint center; w spans x, d spans y.
  for (const b of data.buildings) {
    const bounds = [toLatLng([b.x - b.w / 2, b.y - b.d / 2]), toLatLng([b.x + b.w / 2, b.y + b.d / 2])];
    L.rectangle(bounds, {
      color: data.categories[b.category] ?? "#999",
      weight: 1,
      fillOpacity: 0.75,
    })
      .bindTooltip(b.name)
      .bindPopup(buildingPopup(b, data.categories))
      .addTo(layers.Buildings);
  }

  for (const n of data.nodes) {
    const style = NODE_STYLE[n.type];
    if (!style) continue;
    L.circleMarker(toLatLng([n.x, n.y]), style).bindTooltip(n.name).addTo(layers["Gates & transit"]);
  }

  Object.values(layers).forEach((l) => l.addTo(map));
  L.control.layers(null, layers, { collapsed: false }).addTo(map);

  const allPoints = data.nodes.map((n) => toLatLng([n.x, n.y]));
  map.fitBounds(L.latLngBounds(allPoints).pad(0.05));
}

loadMap();
