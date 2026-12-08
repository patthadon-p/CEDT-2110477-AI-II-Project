# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Interactive Chulalongkorn University campus map for the course 2110477 AI II. Buildings are graph nodes and walkable routes are weighted, undirected edges. There are two game modes that compare search algorithms:
- **Blind**: DFS, BFS, IDS
- **Informed**: Uniform Cost Search, A*, Greedy Best-First

Each algorithm's search is animated step by step, and the results are compared on these metrics: nodes expanded, buildings visited, time, total distance, path length and max frontier size. **The game rules and settings for both modes are not decided yet.** Ask the user before inventing game mechanics.

## Commands

The environment is managed with `uv` and the Python version is pinned in `.python-version`. Always run tools through `uv run`.

```bash
uv sync                                           # install deps incl. dev group
uv run uvicorn chula_map.app:app --reload         # dev server at http://127.0.0.1:8000
uv run pytest                                     # all tests
uv run pytest tests/test_graph.py::test_name      # single test
uv run ruff check . --fix && uv run ruff format . # lint + format
```

## Architecture

- **Data** (`data/cu-map.json`, schema in README): the single source of truth for the map and the graph. Coordinates are **source-image pixels** (x east, y south), not lat/lng. Multiply by `meta.metersPerUnit` to get meters. Building `x`/`y` is the footprint center. `roads` are drawn for context only and are not graph edges.
- **Graph** (`graph.py`): the search graph contains *all* nodes: `building` entrance nodes, `path` junctions, `gate` and `transit`. Buildings are degree-1 leaves (`b-<buildingId>`) attached by one `entrance` edge, so a route between buildings always passes through `path` nodes. `neighbors()` returns neighbors **sorted by id**, which keeps DFS/BFS/IDS expansion order deterministic. `heuristic()` is the pixel Euclidean distance × `metersPerUnit`. It is admissible only because every edge's `distanceM` is at least the straight-line distance between its endpoints. This invariant is enforced by a test, so when editing the data, round distances **up**, never down.
- **Backend computes and frontend replays.** The algorithms run in Python (`src/chula_map/search/`). Every algorithm must return a `SearchResult` (`search/base.py`) that contains the final path, the metrics, and a `trace` of `SearchStep` (expanded node, frontier and visited set at each step, plus `depth_limit` for IDS). The frontend (`static/app.js`, vanilla JS + Leaflet `CRS.Simple`) only fetches JSON and animates the trace. Keep visualization and comparison based on this one contract, and do not add per-algorithm special cases in JS.
- **Frontend coordinates**: convert every point with `toLatLng([x, y]) -> [-y, x]` so that pixel y-down maps onto Leaflet's y-up.
- **App** (`app.py`): the JSON API lives under `/api/*`. `/api/map` returns the raw JSON file unchanged. The static mount at `/` must stay **last**, otherwise it shadows the API. The graph is loaded once through the `lru_cache`'d `get_graph()`. `DEFAULT_DATA_PATH` is resolved relative to the repo root, so it works with the editable install from `uv sync` but not from a built wheel.
