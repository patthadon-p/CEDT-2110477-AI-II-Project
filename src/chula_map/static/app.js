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
let solver = null; // the search runner/replayer, created in loadMap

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
    </dl>
    <div class="info-actions">
      <button type="button" class="btn btn-ghost" data-set="start"><svg class="icon"><use href="#i-start"/></svg>Start</button>
      <button type="button" class="btn btn-ghost" data-set="goal"><svg class="icon"><use href="#i-goal"/></svg>Goal</button>
    </div>`;
  document.getElementById("info-card")
    .querySelectorAll("[data-set]")
    .forEach((btn) => btn.addEventListener("click", () => solver?.setEndpoint(btn.dataset.set, b.id)));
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

function drawBuildings(data, onPick) {
  const buildings = L.layerGroup();
  const labels = L.layerGroup();
  const entries = new Map();

  // Building x/y is the footprint center; w spans x, d spans y.
  for (const b of data.buildings) {
    const bounds = [toLatLng([b.x - b.w / 2, b.y - b.d / 2]), toLatLng([b.x + b.w / 2, b.y + b.d / 2])];
    // Own pane so the search can dim/restore buildings individually, outside
    // the blanket overlay-pane dim.
    const rect = L.rectangle(bounds, {
      ...STYLE.building,
      fillColor: data.categories[b.category] ?? "#999",
      pane: "buildings",
    })
      .bindTooltip(`<strong>${b.id}</strong> ${b.name}`, { direction: "top", offset: [0, -4] })
      .addTo(buildings);
    const entry = { building: b, rect };
    entries.set(b.id, entry);

    // During a search the solver owns building colors, so hover stays out of it.
    rect.on("mouseover", () => {
      if (map.getContainer().classList.contains("is-searching")) return;
      if (selected?.rect !== rect) rect.setStyle(STYLE.buildingHover);
    });
    rect.on("mouseout", () => {
      if (map.getContainer().classList.contains("is-searching")) return;
      if (selected?.rect !== rect) rect.setStyle(STYLE.building);
    });
    rect.on("click", (ev) => {
      L.DomEvent.stopPropagation(ev);
      selectBuilding(entry, data);
      onPick?.(entry.building);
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

// ---------------------------------------------------------------------------
// Search solver: pick a start and goal, run an algorithm on the backend, then
// replay its trace (expanded / frontier / visited) step by step on the map.
// The frontend never re-implements an algorithm; it only animates the trace.
// ---------------------------------------------------------------------------

// Abbreviations shown on the segmented control; the catalog still drives which
// algorithms exist, their order and their category.
const ALGO_SHORT = { bfs: "BFS", dfs: "DFS", ids: "IDS", ucs: "UCS", astar: "A*", greedy: "Greedy" };

// Viz marker styles read the shared --viz-* tokens so colors live only in CSS.
function vizStyles() {
  const css = getComputedStyle(document.documentElement);
  const c = (k) => css.getPropertyValue(k).trim();
  const base = { color: "#fff", weight: 1.5, opacity: 1, fillOpacity: 0.9 };
  return {
    visited: { ...base, radius: 4, weight: 1, fillColor: c("--viz-visited"), fillOpacity: 0.8 },
    frontier: { ...base, radius: 5, fillColor: c("--viz-frontier") },
    current: { ...base, radius: 7, weight: 2, fillColor: c("--viz-current"), fillOpacity: 1 },
    path: { color: c("--viz-path"), weight: 6, opacity: 1, lineCap: "round", lineJoin: "round" },
    pathCasing: { color: "#ffffff", weight: 11, opacity: 0.95, lineCap: "round", lineJoin: "round" },
  };
}

function createSolver(data, nodes, entries) {
  const el = (id) => document.getElementById(id);
  const buildingOf = (nodeId) => nodes[nodeId]; // nodes keyed by id, incl. b-* entrances
  const style = vizStyles();
  const keyOf = (b) => `${b.id} · ${b.name}`;

  // The search overlay and flags live above the base map in their own panes,
  // so the base can be dimmed while a search plays without touching either.
  map.createPane("search");
  map.getPane("search").style.zIndex = 450;
  map.createPane("flags");
  map.getPane("flags").style.zIndex = 610;
  const searchRenderer = L.svg({ pane: "search" });

  el("building-list").innerHTML = data.buildings
    .map((b) => `<option value="${keyOf(b)}"></option>`)
    .join("");

  // --- map overlays -------------------------------------------------------
  const nodeLayer = L.layerGroup().addTo(map); // frontier / visited / current dots
  const pathLayer = L.layerGroup().addTo(map); // final path, once found
  const flagLayer = L.layerGroup().addTo(map); // start / goal flags
  const markers = new Map(); // nodeId -> circleMarker (created on demand)
  let active = new Map(); // nodeId -> state class currently applied

  // Buildings start dimmed during a search and are recolored as the search
  // reaches them; start and goal stay colored throughout.
  const BUILDING_DIM = { color: "#9aa5b1", weight: 1, opacity: 0.25, fillOpacity: 0.08 };
  const buildingColored = new Map(); // buildingId -> currently colored?
  const brightStyle = (b) => ({ ...STYLE.building, fillColor: data.categories[b.category] ?? "#999" });

  // Color = start, goal, and every building whose node is in the visited set.
  function paintBuildings(step) {
    const colored = new Set();
    if (endpoints.start) colored.add(endpoints.start);
    if (endpoints.goal) colored.add(endpoints.goal);
    if (step) {
      for (const id of step.visited) if (id.startsWith("b-")) colored.add(id.slice(2));
    }
    for (const [bid, entry] of entries) {
      const want = colored.has(bid);
      if (buildingColored.get(bid) === want) continue;
      entry.rect.setStyle(want ? brightStyle(entry.building) : BUILDING_DIM);
      buildingColored.set(bid, want);
    }
  }

  function restoreBuildings() {
    for (const [, entry] of entries) entry.rect.setStyle(brightStyle(entry.building));
    buildingColored.clear();
  }

  function markerFor(id) {
    let mk = markers.get(id);
    if (!mk) {
      mk = L.circleMarker(nodeLatLng(nodes[id]), { ...style.visited, renderer: searchRenderer });
      markers.set(id, mk);
    }
    return mk;
  }

  function clearOverlay() {
    nodeLayer.clearLayers();
    updatePath([]);
    active = new Map();
  }

  // Apply a step by diffing against what is already drawn (fast for long traces).
  function paint(step) {
    const desired = new Map();
    for (const id of step.visited) desired.set(id, "visited");
    for (const id of step.frontier) desired.set(id, "frontier");
    desired.set(step.expanded, "current");

    for (const id of [...active.keys()]) {
      if (!desired.has(id)) {
        nodeLayer.removeLayer(markers.get(id));
        active.delete(id);
      }
    }
    for (const [id, cls] of desired) {
      if (active.get(id) === cls) continue;
      const mk = markerFor(id).setStyle(style[cls]).setRadius(style[cls].radius);
      if (!active.has(id)) mk.addTo(nodeLayer);
      if (cls === "current") mk.bringToFront();
      active.set(id, cls);
    }
  }

  // Persistent path lines updated in place each step, so the current solution
  // (start -> the node being expanded) animates instead of being redrawn.
  const pathCasing = L.polyline([], { ...style.pathCasing, renderer: searchRenderer }).addTo(pathLayer);
  const pathLine = L.polyline([], { ...style.path, renderer: searchRenderer }).addTo(pathLayer);
  function updatePath(path) {
    const pts = path.length >= 2 ? path.map((id) => nodeLatLng(nodes[id])) : [];
    pathCasing.setLatLngs(pts);
    pathLine.setLatLngs(pts);
  }

  function drawFlags() {
    flagLayer.clearLayers();
    for (const role of ["start", "goal"]) {
      const id = endpoints[role];
      if (!id) continue;
      L.marker(nodeLatLng(buildingOf(`b-${id}`)), {
        icon: centeredIcon(`route-flag ${role}`, `<span><i>${id}</i></span>`),
        pane: "flags",
        interactive: false,
        keyboard: false,
      }).addTo(flagLayer);
    }
  }

  // --- playback state -----------------------------------------------------
  const endpoints = { start: null, goal: null };
  let algo = "bfs";
  let run = null; // { result, comparison }
  let index = 0;
  let playing = false;
  let timer = null; // requestAnimationFrame id
  let lastT = 0; // timestamp of the last rendered frame

  // --- algorithm segmented control ---------------------------------------
  const categoryOf = {}; // algo key -> "blind" | "informed", from the catalog
  function buildAlgoControls(catalog) {
    const groups = { blind: el("algo-blind"), informed: el("algo-informed") };
    for (const a of catalog) {
      categoryOf[a.key] = a.category;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn";
      btn.textContent = ALGO_SHORT[a.key] ?? a.key;
      btn.title = a.name;
      btn.setAttribute("aria-pressed", String(a.key === algo));
      btn.addEventListener("click", () => selectAlgo(a.key));
      groups[a.category]?.append(btn);
      btn.dataset.algo = a.key;
    }
  }

  function selectAlgo(key) {
    algo = key;
    for (const btn of document.querySelectorAll(".seg-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.algo === key));
    }
    if (endpoints.start && endpoints.goal) start();
  }

  // --- endpoints ----------------------------------------------------------
  function resolveBuilding(text) {
    const q = text.trim().toLowerCase();
    if (!q) return null;
    return (
      data.buildings.find((b) => keyOf(b).toLowerCase() === q) ??
      data.buildings.find((b) => b.id.toLowerCase() === q) ??
      data.buildings.find((b) => b.name.toLowerCase().includes(q)) ??
      null
    );
  }

  function setEndpoint(role, buildingId) {
    endpoints[role] = buildingId;
    el(`${role}-input`).value = buildingId
      ? keyOf(data.buildings.find((b) => b.id === buildingId))
      : "";
    drawFlags();
    refreshRunButton();
    if (endpoints.start && endpoints.goal) start();
  }

  // Map click: fill start, then goal; a third click starts a new pair.
  function pickFromMap(building) {
    if (!endpoints.start || (endpoints.start && endpoints.goal)) {
      clearRun();
      setEndpoint("goal", null);
      setEndpoint("start", building.id);
    } else if (building.id !== endpoints.start) {
      setEndpoint("goal", building.id);
    }
  }

  function refreshRunButton() {
    el("run-btn").disabled = !(endpoints.start && endpoints.goal);
  }

  // --- run + replay -------------------------------------------------------
  function setPhase(text, kind) {
    const badge = el("phase-label");
    badge.textContent = text;
    badge.className = `badge${kind ? ` is-${kind}` : ""}`;
  }

  async function start() {
    if (!endpoints.start || !endpoints.goal) return;
    stop();
    el("transport").hidden = false;
    el("live-metrics").hidden = false;
    setPhase("computing", "loading");
    let payload;
    try {
      const url = `/api/search?start=${endpoints.start}&goal=${endpoints.goal}&algo=${algo}`;
      payload = await (await fetch(url)).json();
    } catch {
      setPhase("error");
      return;
    }
    run = payload;
    map.getContainer().classList.add("is-searching");
    clearOverlay();
    const scrub = el("t-scrub");
    scrub.max = String(run.result.trace.length - 1);
    renderComparison();
    goTo(0);
    play();
  }

  function clearRun() {
    stop();
    run = null;
    map.getContainer().classList.remove("is-searching");
    restoreBuildings();
    clearOverlay();
    flagLayer.clearLayers();
    el("transport").hidden = true;
    el("live-metrics").hidden = true;
    el("compare-card").hidden = true;
  }

  function goTo(i) {
    if (!run) return;
    const trace = run.result.trace;
    index = Math.max(0, Math.min(i, trace.length - 1));
    paint(trace[index]);
    paintBuildings(trace[index]);
    updatePath(trace[index].path);
    const atEnd = index === trace.length - 1;
    const scrub = el("t-scrub");
    scrub.value = String(index);
    const span = Number(scrub.max) || 1;
    scrub.style.setProperty("--fill", `${(index / span) * 100}%`);
    renderLiveMetrics(atEnd);
    if (!playing) setPhase(atEnd ? "done" : "paused", atEnd ? "done" : null);
  }

  function step(delta) {
    stop();
    goTo(index + delta);
  }

  function play() {
    if (!run) return;
    if (index >= run.result.trace.length - 1) goTo(0); // replay from the top
    playing = true;
    setPhase("streaming", "running");
    el("t-play").querySelector("use").setAttribute("href", "#i-pause");
    lastT = performance.now();
    timer = requestAnimationFrame(frame);
  }

  function stop() {
    playing = false;
    if (timer) cancelAnimationFrame(timer);
    timer = null;
    const use = el("t-play").querySelector("use");
    if (use) use.setAttribute("href", "#i-play");
  }

  // A frame-paced clock: advance as many steps as real time allows, so playback
  // keeps an even cadence regardless of frame rate instead of setTimeout drift.
  function frame(now) {
    if (!playing || !run) return;
    const last = run.result.trace.length - 1;
    const interval = 1000 / Number(el("t-speed").value);
    let next = index;
    let elapsed = now - lastT;
    while (elapsed >= interval && next < last) {
      next += 1;
      elapsed -= interval;
    }
    if (next !== index) {
      lastT = now - elapsed; // keep the remainder so speed stays exact
      goTo(next);
    }
    if (index >= last) {
      stop();
      goTo(index); // re-render once stopped so the phase badge reads "done"
      return;
    }
    timer = requestAnimationFrame(frame);
  }

  function togglePlay() {
    if (playing) {
      stop();
      goTo(index);
    } else {
      play();
    }
  }

  // --- metrics ------------------------------------------------------------
  function renderLiveMetrics(atEnd) {
    const r = run.result;
    const step = r.trace[index];
    const rows = [
      ["Expanded so far", index + 1],
      ["Frontier size", step.frontier.length],
    ];
    if (step.depth_limit !== null && step.depth_limit !== undefined) {
      rows.push(["Depth limit", step.depth_limit]);
    }
    if (atEnd) {
      rows.push(["Path distance", `${Math.round(r.total_distance_m)} m`]);
      rows.push(["Path hops", Math.max(0, r.path.length - 1)]);
      rows.push(["Total expanded", r.nodes_expanded]);
      rows.push(["Max frontier", r.max_frontier_size]);
      rows.push(["Time", `${r.elapsed_ms.toFixed(2)} ms`]);
    }
    el("live-metrics").innerHTML = rows
      .map(([k, v]) => `<div><dt>${k}</dt><dd class="mono">${v}</dd></div>`)
      .join("");
    el("step-label").textContent = `step ${index + 1} / ${r.trace.length}`;
  }

  function renderComparison() {
    const card = el("compare-card");
    card.hidden = false;
    const rows = run.comparison;
    const metric = (key) => rows.map((r) => r[key]);
    const minOf = (key) => Math.min(...metric(key).filter((v) => v > 0));
    const best = {
      total_distance_m: minOf("total_distance_m"),
      nodes_expanded: minOf("nodes_expanded"),
      max_frontier_size: minOf("max_frontier_size"),
    };
    const nameShort = (k) => ALGO_SHORT[k] ?? k;
    el("compare-body").innerHTML = rows
      .map((r) => {
        const cat = categoryOf[r.algorithm] ?? "informed";
        const cell = (key, val) =>
          `<td class="${r[key] === best[key] ? "best" : ""} mono">${val}</td>`;
        return `<tr data-algo="${r.algorithm}" class="${r.algorithm === algo ? "is-active" : ""}">
          <td><span class="algo-name"><span class="cat-dot cat-${cat}"></span>${nameShort(r.algorithm)}</span></td>
          ${cell("nodes_expanded", r.nodes_expanded)}
          ${cell("total_distance_m", Math.round(r.total_distance_m))}
          <td class="mono">${Math.max(0, r.path.length - 1)}</td>
          ${cell("max_frontier_size", r.max_frontier_size)}
        </tr>`;
      })
      .join("");
    for (const tr of el("compare-body").querySelectorAll("tr")) {
      tr.addEventListener("click", () => selectAlgo(tr.dataset.algo));
    }
  }

  // --- wiring -------------------------------------------------------------
  el("start-input").addEventListener("change", (e) => {
    const b = resolveBuilding(e.target.value);
    setEndpoint("start", b ? b.id : null);
    if (b) selectBuilding(entries.get(b.id), data, { fly: true });
  });
  el("goal-input").addEventListener("change", (e) => {
    const b = resolveBuilding(e.target.value);
    setEndpoint("goal", b ? b.id : null);
    if (b) selectBuilding(entries.get(b.id), data, { fly: true });
  });
  el("run-btn").addEventListener("click", start);
  el("route-clear").addEventListener("click", () => {
    endpoints.start = endpoints.goal = null;
    el("start-input").value = el("goal-input").value = "";
    clearRun();
    refreshRunButton();
  });
  el("route-swap").addEventListener("click", () => {
    const { start: s, goal: g } = endpoints;
    if (!s && !g) return;
    endpoints.start = endpoints.goal = null;
    setEndpoint("start", g);
    setEndpoint("goal", s);
  });
  el("t-play").addEventListener("click", togglePlay);
  el("t-next").addEventListener("click", () => step(1));
  el("t-prev").addEventListener("click", () => step(-1));
  el("t-reset").addEventListener("click", () => step(-index));
  el("t-scrub").addEventListener("input", (e) => {
    stop();
    goTo(Number(e.target.value));
  });
  const speed = el("t-speed");
  const paintSpeedFill = () => {
    const pct = ((speed.value - speed.min) / (speed.max - speed.min)) * 100;
    speed.style.setProperty("--fill", `${pct}%`);
  };
  speed.addEventListener("input", paintSpeedFill);
  paintSpeedFill();

  fetch("/api/algorithms")
    .then((r) => r.json())
    .then(buildAlgoControls);

  return { setEndpoint, pickFromMap };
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
  // Background lives in its own pane so dimming the base map during a search
  // (.is-searching) never touches it; its opacity stays slider-controlled.
  map.createPane("basemap");
  map.getPane("basemap").style.zIndex = 250;
  const background = L.imageOverlay(meta.image, imageBounds, {
    className: "map-bg",
    pane: "basemap",
  }).addTo(map);

  const minZoom = fitImageZoom(meta.imageWidth, meta.imageHeight);
  map.setMinZoom(minZoom);
  map.setView(imageBounds.getCenter(), minZoom, { animate: false });
  map.setMaxBounds(imageBounds);

  const roads = drawRoads(data);
  const walkways = drawWalkways(data, nodes);
  // Buildings render in their own pane so a search can recolor them one by one
  // while roads, walkways and labels stay dimmed.
  map.createPane("buildings");
  map.getPane("buildings").style.zIndex = 420;
  const { buildings, labels, entries } = drawBuildings(data, (b) => solver?.pickFromMap(b));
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
  // Created last so its frontier/visited/path overlay sits on top of the map.
  solver = createSolver(data, nodes, entries);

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
