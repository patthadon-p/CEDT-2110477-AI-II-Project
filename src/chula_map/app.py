"""FastAPI app: serves the map frontend and the graph/search JSON API."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

from chula_map import search
from chula_map.graph import DEFAULT_DATA_PATH, CampusGraph

STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI(title="Chula Campus Map")


@lru_cache(maxsize=1)
def _load_graph(mtime_ns: int) -> CampusGraph:
    return CampusGraph.from_json(DEFAULT_DATA_PATH)


def get_graph() -> CampusGraph:
    """Cached graph, reloaded whenever the data file changes on disk."""
    return _load_graph(DEFAULT_DATA_PATH.stat().st_mtime_ns)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/map")
def campus_map() -> dict:
    """The map data as-is (same schema as data/cu-map.json) for rendering."""
    return get_graph().raw


@app.get("/api/algorithms")
def algorithms() -> list[dict]:
    """The algorithm catalog (key, name, category, fringe, priority) the UI builds from."""
    return search.algorithm_catalog()


def _require_building(graph: CampusGraph, building_id: str, role: str) -> None:
    if graph.building_node_id(building_id) not in graph.nodes:
        raise HTTPException(status_code=404, detail=f"Unknown {role} building: {building_id!r}")


@app.get("/api/search")
def search_path(start: str, goal: str, algo: str) -> dict:
    """Run one algorithm between two buildings and compare it against all six.

    Returns the selected algorithm's full result (with the step-by-step trace)
    plus a trace-free metrics row for every algorithm, so the frontend can
    animate one run and fill the comparison table from a single request.
    """
    if algo not in search.ALGORITHMS:
        raise HTTPException(status_code=404, detail=f"Unknown algorithm: {algo!r}")
    graph = get_graph()
    _require_building(graph, start, "start")
    _require_building(graph, goal, "goal")

    results = search.run_all(graph, start, goal)
    return {
        "result": results[algo].to_dict(include_trace=True),
        "comparison": [r.to_dict(include_trace=False) for r in results.values()],
    }


# Mounted last so /api/* routes take precedence.
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
