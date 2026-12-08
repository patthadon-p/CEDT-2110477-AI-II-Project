"""FastAPI app: serves the map frontend and the graph/search JSON API."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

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


# Mounted last so /api/* routes take precedence.
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
