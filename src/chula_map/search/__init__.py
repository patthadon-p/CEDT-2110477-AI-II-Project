"""Search algorithms. Blind: DFS, BFS, IDS. Informed: UCS, A*, Greedy.

The registry is the single source of truth for which algorithms exist, their
display names and category. The API and the frontend both read from it so the
two never drift.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from time import perf_counter
from typing import TYPE_CHECKING

from chula_map.search.base import FringeEntry, SearchResult, SearchStep
from chula_map.search.blind import bfs, dfs, ids
from chula_map.search.informed import astar, greedy, ucs

if TYPE_CHECKING:
    from chula_map.graph import CampusGraph

SearchFn = Callable[["CampusGraph", str, str], SearchResult]


@dataclass(frozen=True)
class Algorithm:
    key: str
    name: str
    category: str  # "blind" | "informed"
    fringe: str  # "queue" | "stack" | "priority": how the fringe is ordered
    priority: str | None  # the FringeEntry value a priority queue sorts by: "g" | "f" | "h"
    fn: SearchFn


ALGORITHMS: dict[str, Algorithm] = {
    algo.key: algo
    for algo in (
        Algorithm("bfs", "Breadth-First", "blind", "queue", None, bfs),
        Algorithm("dfs", "Depth-First", "blind", "stack", None, dfs),
        Algorithm("ids", "Iterative Deepening", "blind", "stack", None, ids),
        Algorithm("ucs", "Uniform Cost", "informed", "priority", "g", ucs),
        Algorithm("astar", "A*", "informed", "priority", "f", astar),
        Algorithm("greedy", "Greedy Best-First", "informed", "priority", "h", greedy),
    )
}


def algorithm_catalog() -> list[dict[str, str | None]]:
    """Metadata for the UI; no functions. Blind algorithms first, then informed."""
    return [
        {
            "key": a.key,
            "name": a.name,
            "category": a.category,
            "fringe": a.fringe,
            "priority": a.priority,
        }
        for a in ALGORITHMS.values()
    ]


def run(graph: CampusGraph, algo_key: str, start_building: str, goal_building: str) -> SearchResult:
    """Run one algorithm between two building ids (e.g. 'A1'), timing it."""
    algo = ALGORITHMS[algo_key]
    start = graph.building_node_id(start_building)
    goal = graph.building_node_id(goal_building)
    t0 = perf_counter()
    result = algo.fn(graph, start, goal)
    result.elapsed_ms = round((perf_counter() - t0) * 1000, 3)
    return result


def run_all(graph: CampusGraph, start_building: str, goal_building: str) -> dict[str, SearchResult]:
    """Run every algorithm for one pair, keyed by algorithm key."""
    return {key: run(graph, key, start_building, goal_building) for key in ALGORITHMS}


__all__ = [
    "ALGORITHMS",
    "Algorithm",
    "FringeEntry",
    "SearchResult",
    "SearchStep",
    "algorithm_catalog",
    "run",
    "run_all",
]
