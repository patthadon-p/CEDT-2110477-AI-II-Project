"""Shared result/trace types. Every algorithm returns a SearchResult so the
frontend can animate the trace and compare metrics uniformly."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from chula_map.graph import CampusGraph


@dataclass
class FringeEntry:
    """One block of the fringe, as drawn in class: the node plus the values the
    algorithm orders it by. Informed searches fill g/h/f (meters); IDS fills depth."""

    id: str
    g: float | None = None  # path cost from the start
    h: float | None = None  # straight-line estimate to the goal
    f: float | None = None  # g + h
    depth: int | None = None  # edges from the start (IDS)


@dataclass
class SearchStep:
    """One expansion of the search, recorded for step-by-step visualization.

    `frontier` is listed in pop order: frontier[0] is the node expanded next.
    The visited set is not stored: it is the `expanded` nodes of the steps so
    far in the same `depth_limit` iteration, which the frontend rebuilds. Storing
    it per step made long IDS traces grow quadratically (tens of MB).
    """

    expanded: str
    frontier: list[FringeEntry]
    path: list[str] = field(default_factory=list)  # start -> expanded: the current solution
    depth_limit: int | None = None  # used by IDS to show which iteration we're in
    expanded_entry: FringeEntry | None = None  # the expanded node's own g/h/f or depth


@dataclass
class SearchResult:
    algorithm: str
    start: str
    goal: str
    found: bool
    path: list[str] = field(default_factory=list)
    total_distance_m: float = 0.0
    nodes_expanded: int = 0
    max_frontier_size: int = 0
    elapsed_ms: float = 0.0
    trace: list[SearchStep] = field(default_factory=list)

    def to_dict(self, *, include_trace: bool = True) -> dict:
        data = asdict(self)
        if include_trace:
            # Unused values (g/h/f in blind search, depth outside IDS) are left
            # out rather than sent as nulls, to keep the payload small.
            data["trace"] = _drop_none(data["trace"])
        else:
            data.pop("trace")
        return data


def _drop_none(value):
    """Recursively drop None-valued keys from dicts (lists are walked)."""
    if isinstance(value, dict):
        return {k: _drop_none(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_drop_none(v) for v in value]
    return value


def reconstruct_path(parent: dict[str, str | None], goal: str) -> list[str]:
    """Walk parent pointers back from goal to the start node."""
    path: list[str] = []
    node: str | None = goal
    while node is not None:
        path.append(node)
        node = parent[node]
    path.reverse()
    return path


def path_distance(graph: CampusGraph, path: list[str]) -> float:
    """Sum the edge costs along a path of adjacent node ids."""
    return sum(graph.edge_cost(a, b) for a, b in zip(path, path[1:], strict=False))
