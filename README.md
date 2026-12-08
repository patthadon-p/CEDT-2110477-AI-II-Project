# Chula Campus Map: Search Algorithm Playground

An interactive map of the Chulalongkorn University campus. Buildings are **nodes** and walkable routes are **edges**. Use it to explore the campus and to watch classic AI search algorithms find paths between buildings.

Course project for **2110477 Artificial Intelligence II** (CEDT).

## Features (planned)

1. **Interactive map**: shows every building and route. Click a building to see general information about it.
2. **Game modes**:
   - **Blind Search game**: `DFS`, `BFS`, `IDS`
   - **Informed Search game**: `Uniform Cost Search`, `A*`, `Greedy Best-First`
   - Game rules and settings are still to be decided.
3. **Visualization**: animates each algorithm's search step by step (expanded node, frontier, visited set), then shows the final path.
4. **Comparison**: compares the algorithms on metrics such as buildings visited (nodes expanded), time taken, total path distance, path length and maximum frontier size.

## Tech stack

| Layer    | Tool |
|----------|------|
| Backend  | Python 3.11+, [FastAPI](https://fastapi.tiangolo.com/), Uvicorn |
| Frontend | Plain HTML/JS + [Leaflet](https://leafletjs.com/) (`CRS.Simple`, drawn from our own map data, no tiles) |
| Tooling  | [uv](https://docs.astral.sh/uv/) (env + deps), pytest, ruff |

## Getting started

Requires [uv](https://docs.astral.sh/uv/getting-started/installation/).

```bash
uv sync                                                # create .venv and install deps (incl. dev group)
uv run uvicorn chula_map.app:app --reload              # start the dev server
```

Then open http://127.0.0.1:8000.

## Development

```bash
uv run pytest                                          # run all tests
uv run pytest tests/test_graph.py::test_neighbors_are_undirected_and_sorted   # run one test
uv run ruff check .                                    # lint
uv run ruff check . --fix                              # lint + autofix
uv run ruff format .                                   # format
uv add <package>                                       # add a runtime dependency
uv add --dev <package>                                 # add a dev dependency
```

## Project layout

```
data/cu-map.json            # campus map + graph data (see below)
src/chula_map/
  app.py                    # FastAPI app: JSON API + serves static frontend
  graph.py                  # CampusGraph (nodes/edges, straight-line heuristic)
  search/                   # search algorithms + shared SearchResult/SearchStep trace types
  static/                   # frontend (index.html, app.js, style.css)
tests/
```

## Campus data (`data/cu-map.json`)

Coordinates are **pixels of the source map image** (x → east, y → south). `meta.metersPerUnit` (1.2) converts them to meters. All positions, sizes and distances are hand estimates for prototyping.

| Key          | Contents |
|--------------|----------|
| `meta`       | Source, coordinate system, `metersPerUnit`, `floorHeightUnits` |
| `categories` | Building category → display color (`office`, `faculty`, `institute`, `central`, `residence`) |
| `buildings`  | `id`, `name`, `nameTh`, `category`, `x`/`y` (footprint **center**), `w` (east–west size), `d` (north–south size), `floors`, `entranceNodeId` |
| `roads`      | City roads around campus, drawn only for context (`points` polyline, `width`). They are **not** part of the search graph |
| `nodes`      | Graph nodes. `type` is `building` (the entrance, linked by `buildingId`), `path` (walkway junction), `gate` or `transit` (BTS/MRT) |
| `edges`      | Undirected `from`/`to`, `kind` (`walk`, `entrance`, `crossing`), `distanceM` (edge cost) |

Data invariants (checked by `tests/test_graph.py`):
- Every edge's `distanceM` is **at least** the straight-line distance between its endpoints. This keeps the A*/Greedy heuristic admissible.
- The graph is connected.
- Each building is a leaf node joined to the walkway network by a single `entrance` edge.
