// Map data uses pixels of the full campus poster (x east, y south). Leaflet's
// CRS.Simple has y pointing up, so every point is converted with
// toLatLng([x, y]) -> [-y, x]. The background is a crop of that poster whose
// top-left corner sits at (meta.imageOffsetX, meta.imageOffsetY).
const toLatLng = ([x, y]) => [-y, x];
const nodeLatLng = (n) => toLatLng([n.x, n.y]);

const LABEL_MIN_ZOOM = 0; // building ID labels appear at this zoom and closer

const STYLE = {
  casing: { color: "#ffffff", weight: 9, opacity: 0.95, interactive: false },
  walk: { color: "#3d4f63", weight: 5, opacity: 1 },
  crossing: { color: "#e8590c", weight: 5, opacity: 1, dashArray: "8 6" },
  entrance: { color: "#3d4f63", weight: 3, opacity: 0.9, dashArray: "2 5", lineCap: "round" },
  junction: { radius: 3, color: "#3d4f63", weight: 2, fillColor: "#ffffff", fillOpacity: 1 },
  building: { color: "#1f2933", weight: 1.5, opacity: 0.9, fillOpacity: 0.9 },
  buildingHover: { color: "#000000", weight: 3, opacity: 1 },
  buildingSelected: { color: "#f59f00", weight: 4, opacity: 1 },
};

const map = L.map("map", {
  crs: L.CRS.Simple,
  minZoom: -2,
  maxZoom: 3,
  zoomSnap: 0.25,
  zoomDelta: 0.5,
});

let selected = null; // { building, rect }

function pinIcon(className, text) {
  return L.divIcon({ className: "", html: `<span class="pin ${className}">${text}</span>`, iconSize: null });
}

function renderLegend(categories) {
  document.getElementById("legend-categories").innerHTML = Object.entries(categories)
    .map(([name, color]) => `<li><span class="swatch" style="background:${color}"></span>${name}</li>`)
    .join("");
}

function renderInfo(b, data) {
  const color = data.categories[b.category] ?? "#999";
  const m = data.meta.metersPerUnit;
  document.getElementById("info-card").innerHTML = `
    <div class="info-head">
      <span class="chip"><span class="swatch" style="background:${color}"></span>${b.category}</span>
      <span class="info-id">${b.id}</span>
    </div>
    <h2 class="info-name">${b.name}</h2>
    ${b.nameTh ? `<p class="info-th">${b.nameTh}</p>` : ""}
    <dl class="info-facts">
      <dt>Floors</dt><dd>${b.floors}</dd>
      <dt>Footprint</dt><dd>≈ ${Math.round(b.w * m)} × ${Math.round(b.d * m)} m</dd>
      <dt>Graph node</dt><dd>${b.entranceNodeId}</dd>
    </dl>`;
}

function selectBuilding(entry, data, { fly = false } = {}) {
  if (selected) selected.rect.setStyle(STYLE.building);
  selected = entry;
  entry.rect.setStyle(STYLE.buildingSelected).bringToFront();
  renderInfo(entry.building, data);
  if (fly) map.flyToBounds(entry.rect.getBounds(), { maxZoom: 1.5, duration: 0.6 });
}

function clearSelection() {
  if (selected) selected.rect.setStyle(STYLE.building);
  selected = null;
  document.getElementById("info-card").innerHTML =
    '<p class="muted">Click a building on the map to see its details.</p>';
}

function drawWalkways(data, nodes) {
  const group = L.layerGroup();
  const segment = (e) => [nodeLatLng(nodes[e.from]), nodeLatLng(nodes[e.to])];
  const network = data.edges.filter((e) => e.kind !== "entrance");

  // All casings first so they never cover another edge's colored line.
  for (const e of network) L.polyline(segment(e), STYLE.casing).addTo(group);
  for (const e of data.edges) {
    L.polyline(segment(e), STYLE[e.kind] ?? STYLE.walk)
      .bindTooltip(`${e.distanceM} m · ${e.kind}`, { sticky: true })
      .addTo(group);
  }
  for (const n of data.nodes) {
    if (n.type === "path") {
      L.circleMarker(nodeLatLng(n), STYLE.junction).bindTooltip(n.id).addTo(group);
    }
  }
  return group;
}

function drawBuildings(data) {
  const buildings = L.layerGroup();
  const labels = L.layerGroup();
  const entries = new Map();

  // Building x/y is the footprint center; w spans x, d spans y.
  for (const b of data.buildings) {
    const bounds = [toLatLng([b.x - b.w / 2, b.y - b.d / 2]), toLatLng([b.x + b.w / 2, b.y + b.d / 2])];
    const rect = L.rectangle(bounds, { ...STYLE.building, fillColor: data.categories[b.category] ?? "#999" })
      .bindTooltip(`<strong>${b.id}</strong> ${b.name}`, { direction: "top", offset: [0, -4] })
      .addTo(buildings);
    const entry = { building: b, rect };
    entries.set(b.id, entry);

    rect.on("mouseover", () => selected?.rect !== rect && rect.setStyle(STYLE.buildingHover));
    rect.on("mouseout", () => selected?.rect !== rect && rect.setStyle(STYLE.building));
    rect.on("click", (ev) => {
      L.DomEvent.stopPropagation(ev);
      selectBuilding(entry, data);
    });

    L.marker(toLatLng([b.x, b.y]), {
      icon: L.divIcon({ className: "building-label", html: b.id, iconSize: null }),
      interactive: false,
      keyboard: false,
    }).addTo(labels);
  }
  return { buildings, labels, entries };
}

function drawPoints(data) {
  const group = L.layerGroup();
  for (const n of data.nodes) {
    if (n.type === "gate") {
      const letter = n.id.replace(/^gate-/, "");
      L.marker(nodeLatLng(n), { icon: pinIcon("gate", letter) }).bindTooltip(n.name).addTo(group);
    } else if (n.type === "transit") {
      const kind = n.id.startsWith("bts") ? "BTS" : "MRT";
      L.marker(nodeLatLng(n), { icon: pinIcon("transit", kind) }).bindTooltip(n.name).addTo(group);
    }
  }
  return group;
}

function setupSearch(data, entries) {
  const input = document.getElementById("building-search");
  const keyOf = (b) => `${b.id} · ${b.name}`;
  document.getElementById("building-list").innerHTML = data.buildings
    .map((b) => `<option value="${keyOf(b)}"></option>`)
    .join("");

  input.addEventListener("change", () => {
    const query = input.value.trim().toLowerCase();
    if (!query) return;
    const match =
      data.buildings.find((b) => keyOf(b).toLowerCase() === query) ??
      data.buildings.find((b) => b.id.toLowerCase() === query) ??
      data.buildings.find((b) => b.name.toLowerCase().includes(query));
    if (match) selectBuilding(entries.get(match.id), data, { fly: true });
  });
}

function setupDisplayControls(layers, background) {
  const container = document.getElementById("layer-toggles");
  for (const [name, { layer, visible }] of Object.entries(layers)) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = visible;
    box.addEventListener("change", () => (box.checked ? layer.addTo(map) : layer.remove()));
    label.append(box, name);
    container.append(label);
    if (visible) layer.addTo(map);
  }

  const slider = document.getElementById("bg-opacity");
  background.setOpacity(Number(slider.value));
  slider.addEventListener("input", () => background.setOpacity(Number(slider.value)));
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
  const background = L.imageOverlay(meta.image, imageBounds, { className: "map-bg" }).addTo(map);
  map.setMaxBounds(imageBounds.pad(0.1));

  const roads = L.layerGroup(
    data.roads.map((r) =>
      L.polyline(r.points.map(toLatLng), { color: "#868e96", weight: 4, opacity: 0.7, interactive: false }),
    ),
  );
  const walkways = drawWalkways(data, nodes);
  const { buildings, labels, entries } = drawBuildings(data);
  const points = drawPoints(data);

  // Insertion order = drawing order: buildings sit on top of the walkways.
  setupDisplayControls(
    {
      Roads: { layer: roads, visible: false },
      Walkways: { layer: walkways, visible: true },
      Buildings: { layer: buildings, visible: true },
      "Building IDs": { layer: labels, visible: true },
      "Gates & transit": { layer: points, visible: true },
    },
    background,
  );

  renderLegend(data.categories);
  setupSearch(data, entries);

  const updateLabels = () =>
    map.getContainer().classList.toggle("labels-hidden", map.getZoom() < LABEL_MIN_ZOOM);
  map.on("zoomend", updateLabels);
  map.on("click", clearSelection);

  map.fitBounds(imageBounds);
  updateLabels();
}

loadMap();
