"""Informed search: Uniform Cost Search, A*, Greedy Best-First.

All three are the same best-first graph search over a priority queue; only the
priority key differs:
  - UCS     f = g            (cheapest path cost so far)
  - A*      f = g + h        (cost so far + admissible estimate to goal)
  - Greedy  f = h            (estimate to goal only)

UCS and A* relax (re-open a node when a cheaper path to it appears) and are
optimal here because the straight-line heuristic is admissible. Greedy discovers
each node once and is not optimal.
"""

from __future__ import annotations

import heapq
import itertools
from collections.abc import Callable
from typing import TYPE_CHECKING

from chula_map.search.base import (
    FringeEntry,
    SearchResult,
    SearchStep,
    path_distance,
    reconstruct_path,
)

if TYPE_CHECKING:
    from chula_map.graph import CampusGraph

# key(g, node) -> priority. g is the best known path cost to `node`.
PriorityKey = Callable[[float, str], float]


def _best_first(
    graph: CampusGraph,
    start: str,
    goal: str,
    *,
    key: PriorityKey,
    relax: bool,
    algorithm: str,
) -> SearchResult:
    counter = itertools.count()  # tie-break so heap never compares node ids
    g_cost: dict[str, float] = {start: 0.0}
    parent: dict[str, str | None] = {start: None}
    pushed_at: dict[str, int] = {start: next(counter)}  # counter of each node's live heap entry
    frontier: list[tuple[float, int, str]] = [(key(0.0, start), pushed_at[start], start)]
    in_frontier = {start}
    explored: set[str] = set()
    visited: list[str] = []
    trace: list[SearchStep] = []
    max_frontier = 1
    found = False

    def entry(n: str) -> FringeEntry:
        g, h = g_cost[n], graph.heuristic(n, goal)
        return FringeEntry(n, g=round(g, 1), h=round(h, 1), f=round(g + h, 1))

    while frontier:
        _, _, node = heapq.heappop(frontier)
        if node in explored:
            continue  # stale heap entry left by a relaxation
        explored.add(node)
        in_frontier.discard(node)
        visited.append(node)

        if node != goal:
            for nid, w in graph.neighbors(node):
                if nid in explored:
                    continue
                tentative = g_cost[node] + w
                seen = nid in g_cost
                if not seen or (relax and tentative < g_cost[nid]):
                    g_cost[nid] = tentative
                    parent[nid] = node
                    pushed_at[nid] = next(counter)
                    heapq.heappush(frontier, (key(tentative, nid), pushed_at[nid], nid))
                    in_frontier.add(nid)

        # Show the frontier ordered exactly the way the heap will pop it.
        ordered = sorted(in_frontier, key=lambda n: (key(g_cost[n], n), pushed_at[n]))
        trace.append(
            SearchStep(
                expanded=node,
                frontier=[entry(n) for n in ordered],
                visited=list(visited),
                path=reconstruct_path(parent, node),
                expanded_entry=entry(node),
            )
        )
        max_frontier = max(max_frontier, len(in_frontier))

        if node == goal:
            found = True
            break

    path = reconstruct_path(parent, goal) if found else []
    return SearchResult(
        algorithm=algorithm,
        start=start,
        goal=goal,
        found=found,
        path=path,
        total_distance_m=round(path_distance(graph, path), 1),
        nodes_expanded=len(visited),
        max_frontier_size=max_frontier,
        trace=trace,
    )


def ucs(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    return _best_first(graph, start, goal, key=lambda g, _n: g, relax=True, algorithm="ucs")


def astar(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    return _best_first(
        graph,
        start,
        goal,
        key=lambda g, n: g + graph.heuristic(n, goal),
        relax=True,
        algorithm="astar",
    )


def greedy(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    return _best_first(
        graph,
        start,
        goal,
        key=lambda _g, n: graph.heuristic(n, goal),
        relax=False,
        algorithm="greedy",
    )
