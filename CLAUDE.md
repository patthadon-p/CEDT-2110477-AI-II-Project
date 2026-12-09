# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Interactive Chulalongkorn University campus map for the course 2110477 AI II. Buildings are graph nodes and walkable routes are weighted, undirected edges.

**Current state:**
- All six search algorithms are implemented:
  - **Blind**: BFS, DFS, IDS
  - **Informed**: Uniform Cost Search, A*, Greedy Best-First
- The website already lets you pick a start and goal building and replay any algorithm's search step by step, with a fringe strip under the map.
- Every run also compares all six algorithms on nodes expanded, path distance, path hops and max frontier size. Run time is shown in the live metrics.

**Scope:** the project is the interactive map, the search playground (step-by-step replay with the fringe strip) and the algorithm comparison. The game modes planned earlier have been **dropped**. Don't add game mechanics such as scoring, rounds or win conditions. New features should extend the playground (`/api/search` plus the trace replay), not duplicate it.

## Commands

The environment is managed with `uv` and the Python version is pinned in `.python-version`. Always run tools through `uv run`.

```bash
uv sync                                           # install deps incl. dev group
uv run uvicorn chula_map.app:app --reload         # dev server at http://127.0.0.1:8000
uv run uvicorn app:app --reload                   # same app via the Vercel entry point
uv run pytest                                     # all tests
uv run pytest tests/test_search.py::test_name     # single test
uv run ruff check . --fix && uv run ruff format . # lint + format
```

## Architecture

### Data (`data/cu-map.json`)
- It is the single source of truth for the map and the graph. The schema is in the README.
- **Coordinates are pixels of the full poster `data/chula-map-full.png`** (x east, y south), not lat/lng. To place or fix a node, read its pixel position off *that* image.
- The website background `static/chula-map.png` is a crop of the poster, made by `scripts/crop_map_image.py`. Its top-left corner is at `meta.imageOffsetX/Y` in poster pixels, so the frontend places the image at those bounds and never shifts the data.
  - Do not hand-edit the cropped PNG or the image fields in `meta`. Change the crop boxes in the script and re-run it.
  - Tests check that the PNG size matches `meta` and that every node lies on the image.
- Multiply pixels by `meta.metersPerUnit` to get meters. Building `x`/`y` is the footprint center.
- `roads` are drawn for context only; they are not graph edges. Their `points`/`width` were measured from the white road pixels of the full poster. When changing them, re-measure the poster instead of eyeballing.

### Graph (`graph.py`)
- The search graph contains *all* nodes: `building` entrance nodes, `path` junctions, `gate` and `transit`.
- Buildings are degree-1 leaves (`b-<buildingId>`) attached by one `entrance` edge, so a route between buildings always passes through `path` nodes.
- `neighbors()` returns neighbors **sorted by id**, which keeps BFS/DFS/IDS expansion order deterministic.
- `edge_cost(a, b)` gives the edge distance in meters.
- `heuristic()` is the pixel Euclidean distance × `metersPerUnit`. It is admissible only because every edge's `distanceM` is at least the straight-line distance between its endpoints. A test enforces this invariant, so when editing the data, round distances **up**, never down.

### Search (`src/chula_map/search/`)

**Registry.** `ALGORITHMS` in `__init__.py` is the only list of which algorithms exist. Each entry holds:
- key, display name and category (`blind` or `informed`);
- `fringe`: `queue`, `stack` or `priority`;
- `priority`: the `FringeEntry` value a priority queue sorts by (`g`, `f`, `h`), or `None`.

`/api/algorithms` serves it, and the frontend builds its algorithm buttons, comparison rows and fringe-strip labels from that response. To add an algorithm, add one registry entry; don't hard-code keys elsewhere. (The exception is `ALGO_SHORT` in `app.js`, which only holds the short labels for the table.)

**Blind** (`blind.py`):
- BFS and DFS share `_frontier_search(lifo=...)`. A node is marked reached when it is discovered, and its parent is set at the same time.
- DFS pushes neighbors in reverse, so the smallest id is expanded first.
- IDS runs `_depth_limited()` with limits 0, 1, 2, …. Each iteration is a DFS with an explicit stack, and each stack entry carries its own path and depth. A per-iteration `best_depth` table skips pushing a node already pushed at an equal or shallower depth.
- Every trace step of IDS carries `depth_limit`. Its fringe entries carry `depth`.

**Informed** (`informed.py`):
- UCS, A* and Greedy share `_best_first(key=..., relax=...)`. The three differ only in the priority key (`g`, `g+h`, `h`).
- UCS and A* re-open a node when a cheaper path to it appears (`relax=True`). Greedy discovers each node only once.
- Stale heap entries are skipped when they are popped.
- `pushed_at` keeps the heap counter of each node's live entry. The trace sorts the fringe by `(priority, pushed_at)`, which is exactly the heap's pop order, ties included.
- Each fringe entry carries `g`, `h` and `f`.

**Trace contract (backend computes, frontend replays):**
- Every algorithm returns a `SearchResult` (`base.py`). It holds the path, the metrics and a `trace` of `SearchStep`s.
- Each `SearchStep` holds:
  - `expanded` (node id) and `expanded_entry` (its own `FringeEntry`);
  - `frontier`;
  - `path` (start → expanded node, the current solution path);
  - `depth_limit` for IDS.
- `frontier` is a list of `FringeEntry(id, g, h, f, depth)` **in pop order**: `frontier[0]` is the next node expanded, for every algorithm. A stack is listed top first. Unused values are `None`, and `SearchResult.to_dict()` drops them from the trace JSON.
- **There is no `visited` field.** The visited set is the `expanded` nodes of the steps so far in the same `depth_limit` iteration. The frontend rebuilds it (`indexRounds`/`visitedAt` in `app.js`). Storing it per step made IDS traces grow quadratically, up to 20 MB. Don't add per-step data that repeats earlier steps; see the Vercel limit under App.
- `elapsed_ms` is set by the `run()` wrapper, not by the algorithms.
- Keep visualization and comparison based on this one contract. Do not add per-algorithm special cases in JS. The UI reads the fringe kind and sort key from the catalog, and shows g/h/f, `depth` or `depth_limit` only when the entries carry them.

**Tests** (`tests/test_search.py`):
- A small `line_graph` fixture separates the fewest-hop route from the fewest-meter route.
- On the campus graph, the tests check:
  - UCS and A* match an independent Dijkstra.
  - BFS and IDS return a fewest-hop route.
  - A* expands no more nodes than UCS.
  - Traces are replayable.
  - Runs are deterministic.
  - `frontier[0]` is always the next node expanded.
  - Informed entries have `f = g + h` and are sorted by the algorithm's `priority`.
  - IDS entry depths stay within the limit.

### App (`app.py`)
- The JSON API lives under `/api/*`.
- `/api/map` returns the raw JSON file unchanged.
- `/api/search?start=&goal=&algo=` runs **all six** algorithms. It returns the selected one with its trace, plus a trace-free row for every algorithm. An unknown building or algorithm returns 404.
- `/api/search` returns a `StreamingResponse` (`_stream_json`), because Vercel Functions reject non-streamed bodies over 4.5 MB. The trace is also kept small enough to fit under that limit anyway. `test_api_search_streams_and_fits_the_vercel_response_limit` guards the worst pair, B91 → A51 IDS (about 4.1 MB).
- The static mount at `/` must stay **last**, otherwise it shadows the API.
- `get_graph()` caches the graph keyed on the data file's mtime, so edits to `cu-map.json` show up on the next request without a restart. (uvicorn `--reload` only watches `.py` files.)
- `DEFAULT_DATA_PATH` is resolved relative to the repo root. It works with the editable install from `uv sync`, but not from a built wheel.

### Deployment (Vercel)
- The root `app.py` is Vercel's entry point. It puts `src/` first on `sys.path` and re-exports `chula_map.app:app`, so the source tree is used (and `DEFAULT_DATA_PATH` resolves) even if Vercel also installs the package.
- `vercel.json` `excludeFiles` keeps tests, scripts and the poster PNG out of the function bundle. Never exclude `data/cu-map.json`.
- `.vercelignore` only affects CLI uploads; Git deployments follow `.gitignore`.
- Avoid top-level middleware. Vercel's docs say it turns off serving the `StaticFiles` mount from the CDN.

### Frontend (`static/`: vanilla JS + Leaflet `CRS.Simple`, no build step)

**Coordinates.** Convert every point with `toLatLng([x, y]) -> [-y, x]` so that pixel y-down maps onto Leaflet's y-up.

**Base map** (`loadMap` and the `draw*` functions):
- The base map styles live in the `STYLE` object in `app.js`.
- Roads are drawn at their real `width`, so `drawRoads().rescale()` resets their weight on every zoom.
- Labels use the zero-size `centeredIcon()`.
- The minimum zoom (`fitImageZoom`) makes the background exactly fit the viewport, and it is recomputed on resize.
- Walkways are a neutral slate with a white casing, which leaves strong colors free for the search overlay.

**Search playground** (`createSolver`): endpoint picking, algorithm buttons, the fetch to `/api/search`, trace playback, live metrics and the comparison table.
- **Picking endpoints:** the first map click sets the start and the second sets the goal. A third click starts a new pair.
- **When it runs:** a search starts as soon as both endpoints are set, and runs again whenever the algorithm changes.
- **Playback:** a `requestAnimationFrame` clock advances by the speed slider's steps per second.
- **Painting:** `paint()` compares each step with the markers already drawn, so long traces stay fast.
- **Fringe strip:** `createFringeStrip()` renders each step's `frontier` as blocks under the map (`#fringe` in `.map-col`).
  - The strip has a fixed height, so the map never jumps during playback. Long fringes scroll inside it.
  - "Added this step" and "cheaper g" are worked out by comparing with the previous step of the same `depth_limit`.
  - Hovering a block rings its map dot (`hoverNode`, `style.hover`), and hovering a fringe dot highlights its block.
  - A `ResizeObserver` on the map container calls `map.invalidateSize()` when the strip shows or hides.

**Map panes, by z-index:**

| Pane | z-index | Holds |
|------|---------|-------|
| `basemap` | 250 | background image (opacity set by the slider) |
| default overlay pane | Leaflet default | roads and walkways |
| `buildings` | 420 | building shapes |
| `search` | 450 | frontier and visited markers, path |
| `flags` | 610 | start and goal flags |

- While a search plays, `#map.is-searching` dims the overlay and marker panes.
- Buildings stay dimmed and are recolored as the visited set reaches them.
- Hover highlighting is turned off during a search, because the search controls building colors then. Clicking a building still selects it and picks it as an endpoint.

**Styling** (`style.css`):
- Design tokens use shadcn naming (`--primary`, `--card`, …), a 4/8/16/24 spacing scale (`--space-*`) and `--control-h`.
- All icons come from one inline-SVG sprite in `index.html`.
- The search colors are the `--viz-*` CSS tokens. `vizStyles()` reads them at runtime, so colors are defined only in CSS.
- New controls go in the sidebar (`index.html`).
