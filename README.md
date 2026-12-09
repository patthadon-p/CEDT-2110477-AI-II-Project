# Chula Campus Map: Search Algorithm Playground

An interactive map of the Chulalongkorn University campus. Buildings are **nodes** and walkable routes are **edges**. Use it to explore the campus and to watch classic AI search algorithms find paths between buildings.

Course project for **2110477 Artificial Intelligence II** (CEDT).

## Features

1. **Interactive map**: shows every building and route. Click a building to see general information about it.
2. **Six search algorithms**, run on the backend over the campus graph:
   - **Blind**: `BFS`, `DFS`, `IDS`
   - **Informed**: `Uniform Cost Search`, `A*`, `Greedy Best-First`
3. **Step-by-step visualization**: pick a start and goal (click two buildings on the map, or type them in the sidebar). The search runs as soon as both are set, and runs again whenever you pick another algorithm. The chosen algorithm expands nodes one at a time:
   - The map shows the current node, the frontier, the visited set, and the path from the start to the current node.
   - The base map dims while the search plays, and buildings light up as the search reaches them.
   - A **fringe strip** under the map shows the fringe the way it is drawn in class: a row of blocks, the next node to come out first. Each block holds the node name. For informed search it also shows `g`, `h` and `f`, with the value the algorithm sorts by in bold. For IDS it shows the node's depth and the current depth limit.
     - The expanded node sits to the left of the queue.
     - Blocks added this step have a dashed outline.
     - When UCS or A* finds a cheaper route to a node, its old `g` is crossed out.
     - Hovering a block rings its dot on the map, and hovering a fringe dot highlights its block.
   - Playback controls: play/pause, step forward and back, reset, a scrub bar and a speed slider.
   - Live metrics in the sidebar show the frontier size and, for IDS, the depth limit. When the search ends they also show the distance, hops, total expanded, maximum frontier and run time.
4. **Comparison**: every run also computes the other five algorithms and fills a table with nodes expanded, path distance, path hops and maximum frontier size. The best (lowest) value is highlighted in the expanded, distance and frontier columns. Click a row to replay that algorithm.

> The two **game modes** (scoring, win conditions, rounds) are still to be decided. What ships today is the algorithm playground and comparison the modes will build on — no game rules are invented here.

## Algorithms

All six are plain graph searches over `CampusGraph`; they differ only in how the frontier (fringe) is ordered. Each returns a `SearchResult` (see `src/chula_map/search/base.py`) with the final path, the metrics, and a `trace` of `SearchStep`s the frontend replays.

Every step records the fringe as a list of `FringeEntry` blocks **in pop order**, so `frontier[0]` is always the next node expanded. A test checks this for all six algorithms.
- Informed searches fill each entry's `g`, `h` and `f` in meters.
- IDS fills each entry's `depth`.
- `expanded_entry` holds the same values for the node just expanded.

To keep the reply small, a step does **not** repeat the visited set. The frontend rebuilds it from the `expanded` nodes so far in the same `depth_limit` iteration. Values a block doesn't use (for example `g` in BFS) are left out of the JSON instead of being sent as `null`.

| Key | Algorithm | Frontier order | Optimal? |
|-----|-----------|----------------|----------|
| `bfs` | Breadth-First | FIFO queue | Fewest **hops** |
| `dfs` | Depth-First | LIFO stack | No |
| `ids` | Iterative Deepening | depth-limited DFS, limit 0,1,2,… | Fewest **hops** |
| `ucs` | Uniform Cost | priority `g` (path cost) | Fewest **meters** |
| `astar` | A* | priority `g + h` | Fewest **meters** |
| `greedy` | Greedy Best-First | priority `h` (estimate to goal) | No |

`h` is the straight-line distance to the goal (`graph.heuristic`), admissible because every edge is at least as long as the straight line between its endpoints — so UCS and A* return the true shortest route. A* never expands more nodes than UCS (a test checks this). IDS restarts its search at every depth limit, so its `nodes_expanded` and `trace` are much larger than the others, and the comparison table shows this.
- Each iteration is a depth-limited DFS with an explicit stack. Its fringe holds the nodes still waiting, with their depth, as in a hand-worked trace.
- Within an iteration it skips pushing a node already pushed at the same or a shallower depth, so it doesn't re-walk the same node.

Ties are broken by node id: BFS and DFS expand neighbours in ascending id order, which makes every run deterministic.

## Tech stack

| Layer    | Tool |
|----------|------|
| Backend  | Python 3.11+, [FastAPI](https://fastapi.tiangolo.com/), Uvicorn |
| Frontend | Plain HTML/JS + [Leaflet](https://leafletjs.com/) (`CRS.Simple` with the campus map image as background) |
| Tooling  | [uv](https://docs.astral.sh/uv/) (env + deps), pytest, ruff |

## Getting started

Requires [uv](https://docs.astral.sh/uv/getting-started/installation/).

```bash
uv sync                                                # create .venv and install deps (incl. dev group)
uv run uvicorn chula_map.app:app --reload              # start the dev server
```

Then open http://127.0.0.1:8000.

## Deploying to Vercel

The app deploys to [Vercel](https://vercel.com) as one FastAPI function. The frontend's `StaticFiles` mount is served from Vercel's CDN. Three files at the repo root set this up:

| File | Purpose |
|------|---------|
| `app.py` | Vercel's entry point. Vercel looks for a FastAPI `app` in a root `app.py`; this one puts `src/` on the import path and re-exports `chula_map.app:app`. |
| `vercel.json` | Leaves `tests/`, `scripts/` and the 1.9 MB poster `data/chula-map-full.png` out of the function bundle. `data/cu-map.json` must stay in, because the API reads it at runtime. |
| `.vercelignore` | Keeps `.venv`, caches, tests and scripts out of `vercel` CLI uploads. Git deployments follow `.gitignore` instead. |

Vercel installs the dependencies from `pyproject.toml`/`uv.lock` and uses Python 3.13 from `.python-version`.

**Deploy from GitHub (recommended):** import the repository at [vercel.com/new](https://vercel.com/new). Vercel detects FastAPI, so no build settings are needed. Every push to `main` deploys to production, and every pull request gets a preview URL.

**Deploy from the CLI:**

```bash
npm i -g vercel
vercel login
vercel          # preview deployment
vercel --prod   # production deployment
```

To test the same entry point Vercel uses: `uv run uvicorn app:app --reload`.

**Response size:** Vercel Functions reject non-streamed response bodies over 4.5 MB. A long IDS trace between the farthest buildings is the biggest reply (about 4 MB). For that reason `/api/search` streams its JSON, and the trace is kept slim (see [Algorithms](#algorithms)). A test checks the worst pair (`B91` → `A51`, 9,288 IDS steps) stays under the limit.

## Development

```bash
uv run pytest                                          # run all tests
uv run pytest tests/test_search.py                     # run one test file
uv run pytest tests/test_graph.py::test_neighbors_are_undirected_and_sorted   # run one test
uv run ruff check .                                    # lint
uv run ruff check . --fix                              # lint + autofix
uv run ruff format .                                   # format
uv add <package>                                       # add a runtime dependency
uv add --dev <package>                                 # add a dev dependency
```

## HTTP API

All endpoints live under `/api/*`; the static frontend is served from `/`.

| Endpoint | Returns |
|----------|---------|
| `GET /api/health` | `{"status": "ok"}` |
| `GET /api/map` | the raw `cu-map.json` for rendering |
| `GET /api/algorithms` | the algorithm catalog `[{key, name, category, fringe, priority}]` the UI builds its controls and fringe strip from. `fringe` is `queue`, `stack` or `priority`; `priority` is the value a priority queue sorts by (`g`, `f` or `h`), or `null` |
| `GET /api/search?start=<id>&goal=<id>&algo=<key>` | the selected algorithm's full result **with** its trace, plus a trace-free metrics row for **all six** (`{"result": …, "comparison": […]}`). The JSON is streamed in chunks (see [Deploying to Vercel](#deploying-to-vercel)) |

`start`/`goal` are building ids (e.g. `A1`); an unknown building or algorithm returns `404`. One request drives one run of the animation and the whole comparison table.

## Web / UI build

The frontend is plain HTML/CSS/JS (no build step) and follows a small, fixed design system so the sidebar reads as one surface:

- **Tokens** — shadcn/ui naming in the `:root` of `static/style.css`: `--background`, `--card`, `--foreground`, `--border`, and a single accent `--primary` (with `--primary-foreground`, `--radius`). Components (card, button, segmented control, badge, table, slider) mirror [ui.shadcn.com](https://ui.shadcn.com).
- **Spacing** — a 4 / 8 / 16 / 24 scale via `--space-1/2/4/6`. Controls share `--control-h` (32px) so rows line up at equal heights (transport buttons, metric rows, table rows).
- **One icon set** — a single inline-SVG sprite of 16px stroke glyphs (`#i-play`, `#i-next`, …) defined once in `index.html` and referenced with `<use>`. No emoji are used as icons.
- **One accent, no decoration** — colour comes only from `--primary`; no gradient text and no glow. The search-visualization colours (`--viz-start/goal/current/frontier/visited/path`) are *data* colours, in the same spirit as the building-category colours, not extra UI accents; the final path reuses `--primary`.
- **AI run states** — the run badge shows the asynchronous states of a search the way a streaming AI action does: a pulsing **computing** (loading) while the backend runs, **streaming** while the trace animates, and **done** when the goal is reached. A search needs no approval step, so that state is intentionally absent.

To restyle, change the tokens in `static/style.css`; the colours there are the single source (the map overlay reads `--viz-*` at runtime).

## Project layout

```
app.py                      # Vercel entry point (re-exports chula_map.app:app)
vercel.json / .vercelignore # Vercel function bundle and CLI upload exclusions
data/cu-map.json            # campus map + graph data (see below)
data/chula-map-full.png     # original campus map poster (coordinate reference)
scripts/crop_map_image.py   # builds the website background from the poster
src/chula_map/
  app.py                    # FastAPI app: JSON API (/api/*) + serves static frontend
  graph.py                  # CampusGraph (nodes/edges, straight-line heuristic)
  search/
    base.py                 # SearchResult / SearchStep / FringeEntry trace contract + path helpers
    blind.py                # BFS, DFS, IDS
    informed.py             # UCS, A*, Greedy (shared best-first core)
    __init__.py             # algorithm registry + run / run_all
  static/                   # frontend (index.html, app.js, style.css)
tests/
  test_graph.py             # graph + data invariants
  test_search.py            # algorithm correctness, trace invariants, API
```

## Campus data (`data/cu-map.json`)

Coordinates are **pixels of the full campus map poster** `data/chula-map-full.png` (1797×1303, x → east, y → south), which the data was traced from. The website background `src/chula_map/static/chula-map.png` is a crop of that poster without the print margins and legend panels. It is generated by:

```bash
uv run python scripts/crop_map_image.py   # rewrites the cropped PNG and the image fields in meta
```

`meta.metersPerUnit` (1.2) converts pixels to meters. All positions, sizes and distances are hand estimates for prototyping.

| Key          | Contents |
|--------------|----------|
| `meta`       | Source, coordinate system, background `image`, its top-left `imageOffsetX`/`imageOffsetY` in poster pixels, `imageWidth`/`imageHeight`, `metersPerUnit`, `floorHeightUnits` |
| `categories` | Building category → display color (`office`, `faculty`, `institute`, `central`, `residence`) |
| `buildings`  | `id`, `name`, `nameTh`, `category`, `x`/`y` (footprint **center**), `w` (east–west size), `d` (north–south size), `floors`, `entranceNodeId` |
| `roads`      | City roads around campus (`points` centerline and `width`, both measured from the poster's road pixels, plus an optional `labelAt` 0–1 position for the name label). They are drawn for context only and are **not** part of the search graph |
| `nodes`      | Graph nodes. `type` is `building` (the entrance, linked by `buildingId`), `path` (walkway junction), `gate` or `transit` (BTS/MRT) |
| `edges`      | Undirected `from`/`to`, `kind` (`walk`, `entrance`, `crossing`), `distanceM` (edge cost) |

Data invariants (checked by `tests/test_graph.py`):
- Every edge's `distanceM` is **at least** the straight-line distance between its endpoints. This keeps the A*/Greedy heuristic admissible.
- The graph is connected.
- Each building is a leaf node joined to the walkway network by a single `entrance` edge.
