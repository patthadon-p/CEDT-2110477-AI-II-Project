// Map data uses pixels of the full campus poster (x east, y south). Leaflet's
// CRS.Simple has y pointing up, so every point is converted with
// toLatLng([x, y]) -> [-y, x]. At zoom z one poster pixel is 2^z screen pixels.
// The background is a crop of the poster whose top-left corner sits at
// (meta.imageOffsetX, meta.imageOffsetY).
const toLatLng = ([x, y]) => [-y, x];
const nodeLatLng = (n) => toLatLng([n.x, n.y]);
const pxScale = () => 2 ** map.getZoom();

const LABEL_MIN_ZOOM = 0; // building ID labels appear at this zoom and closer

const STYLE = {
  roadEdge: { color: "#c3cad1", opacity: 1, lineCap: "butt", interactive: false },
  roadFill: { color: "#ffffff", opacity: 1, lineCap: "butt" },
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
  maxZoom: 3,
  zoomSnap: 0.25,
  zoomDelta: 0.5,
  maxBoundsViscosity: 1,
});

let selected = null; // { building, rect }

// A zero-size divIcon whose content is centered on the point via CSS.
function centeredIcon(className, html) {
  return L.divIcon({ className: `centered-icon ${className}`, html, iconSize: [0, 0] });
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

// Roads are drawn at their real width (poster pixels), so their stroke weight
// must be rescaled whenever the zoom changes.
function drawRoads(data) {
  const group = L.layerGroup();
  const bands = data.roads.map((r) => {
    const points = r.points.map(toLatLng);
    return {
      road: r,
      edge: L.polyline(points, STYLE.roadEdge),
      fill: L.polyline(points, STYLE.roadFill).bindTooltip(r.name, { sticky: true }),
    };
  });
  // All edges first so one road's outline never cuts across another at a junction.
  bands.forEach(({ edge }) => edge.addTo(group));
  bands.forEach(({ fill }) => fill.addTo(group));

  for (const r of data.roads) {
    const [[x0, y0], [x1, y1]] = r.points;
    let angle = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle <= -90) angle += 180;
    const mid = [x0 + (x1 - x0) * (r.labelAt ?? 0.5), y0 + (y1 - y0) * (r.labelAt ?? 0.5)];
    L.marker(toLatLng(mid), {
      icon: centeredIcon("road-label", `<span style="--angle:${angle}deg">${r.name}</span>`),
      interactive: false,
      keyboard: false,
    }).addTo(group);
  }

  const rescale = () => {
    const s = pxScale();
    for (const { road, edge, fill } of bands) {
      edge.setStyle({ weight: road.width * s + 2 });
      fill.setStyle({ weight: Math.max(1, road.width * s - 1) });
    }
  };
  return { group, rescale };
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
      icon: centeredIcon("building-label", `<span>${b.id}</span>`),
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
      L.marker(nodeLatLng(n), { icon: centeredIcon("", `<span class="pin gate">${letter}</span>`) })
        .bindTooltip(n.name)
        .addTo(group);
    } else if (n.type === "transit") {
      const kind = n.id.startsWith("bts") ? "BTS" : "MRT";
      L.marker(nodeLatLng(n), { icon: centeredIcon("", `<span class="pin transit">${kind}</span>`) })
        .bindTooltip(n.name)
        .addTo(group);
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
  const output = document.getElementById("bg-opacity-value");
  const apply = () => {
    const percent = Number(slider.value);
    background.setOpacity(percent / 100);
    output.textContent = `${percent}%`;
    slider.style.setProperty("--fill", `${percent}%`);
  };
  slider.addEventListener("input", apply);
  apply();
}

// The farthest the user can zoom out is the zoom where the whole background
// image just fits the map viewport. Recomputed whenever the window resizes.
function fitImageZoom(imageWidth, imageHeight) {
  const size = map.getSize();
  return Math.log2(Math.min(size.x / imageWidth, size.y / imageHeight));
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

  const minZoom = fitImageZoom(meta.imageWidth, meta.imageHeight);
  map.setMinZoom(minZoom);
  map.setView(imageBounds.getCenter(), minZoom, { animate: false });
  map.setMaxBounds(imageBounds);

  const roads = drawRoads(data);
  const walkways = drawWalkways(data, nodes);
  const { buildings, labels, entries } = drawBuildings(data);
  const points = drawPoints(data);

  // Insertion order = drawing order: roads, then walkways, then buildings.
  setupDisplayControls(
    {
      Roads: { layer: roads.group, visible: true },
      Walkways: { layer: walkways, visible: true },
      Buildings: { layer: buildings, visible: true },
      "Building IDs": { layer: labels, visible: true },
      "Gates & transit": { layer: points, visible: true },
    },
    background,
  );

  renderLegend(data.categories);
  setupSearch(data, entries);

  const container = map.getContainer();
  const onZoom = () => {
    const zoom = map.getZoom();
    container.classList.toggle("labels-hidden", zoom < LABEL_MIN_ZOOM);
    container.style.setProperty("--label-size", `${Math.min(16, Math.max(12, 13 + 2 * zoom))}px`);
    roads.rescale();
  };
  map.on("zoomend", onZoom);
  map.on("resize", () => {
    const fit = fitImageZoom(meta.imageWidth, meta.imageHeight);
    map.setMinZoom(fit);
    if (map.getZoom() < fit) map.setZoom(fit, { animate: false });
  });
  map.on("click", clearSelection);
  onZoom();
}

loadMap();
