"""Blind (uninformed) search: BFS, DFS, IDS.

These ignore edge weights and the goal's position. BFS expands by fewest edges
(so it returns the shortest-hop path); DFS dives along one branch; IDS runs
depth-limited DFS with a limit that grows until the goal is found, trading
re-expansion for DFS's small memory while still finding a fewest-edge path.
"""

from __future__ import annotations

from collections import deque
from typing import TYPE_CHECKING

from chula_map.search.base import (
    SearchResult,
    SearchStep,
    path_distance,
    reconstruct_path,
)

if TYPE_CHECKING:
    from chula_map.graph import CampusGraph


def _frontier_search(
    graph: CampusGraph, start: str, goal: str, *, lifo: bool, algorithm: str
) -> SearchResult:
    """Graph search with a FIFO (BFS) or LIFO (DFS) frontier.

    Each node is discovered once (parent set on discovery), expanded once. The
    trace snapshots the frontier and the expanded-so-far set at every expansion.
    """
    frontier: deque[str] = deque([start])
    reached = {start}
    parent: dict[str, str | None] = {start: None}
    visited: list[str] = []
    trace: list[SearchStep] = []
    max_frontier = 1
    found = False

    while frontier:
        node = frontier.pop() if lifo else frontier.popleft()
        visited.append(node)

        if node != goal:
            # Expand smallest id first. For a LIFO stack that means pushing the
            # neighbors in reverse so the smallest ends up on top.
            discovered = graph.neighbors(node)
            for nid, _ in reversed(discovered) if lifo else discovered:
                if nid not in reached:
                    reached.add(nid)
                    parent[nid] = node
                    frontier.append(nid)

        trace.append(
            SearchStep(
                expanded=node,
                frontier=list(frontier),
                visited=list(visited),
                path=reconstruct_path(parent, node),
            )
        )
        max_frontier = max(max_frontier, len(frontier))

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


def bfs(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    return _frontier_search(graph, start, goal, lifo=False, algorithm="bfs")


def dfs(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    return _frontier_search(graph, start, goal, lifo=True, algorithm="dfs")


class _IdsState:
    """Mutable bookkeeping for one iterative-deepening iteration."""

    def __init__(self, start: str, limit: int) -> None:
        self.limit = limit
        self.parent: dict[str, str | None] = {start: None}
        self.best_depth: dict[str, int] = {}  # shallowest depth each node reached this round
        self.path: list[str] = []  # root -> current node (the frontier we display)
        self.visited: list[str] = []  # expansion order this round, for the trace
        self.trace: list[SearchStep] = []
        self.expanded = 0
        self.max_frontier = 0


def _dls(graph: CampusGraph, node: str, depth: int, goal: str, s: _IdsState) -> bool:
    """Depth-limited DFS. Cycles are cut by the active path; best_depth pruning
    stops us re-walking a node we already reached at an equal-or-shallower depth,
    which keeps the fewest-hop guarantee without enumerating every route."""
    s.path.append(node)
    s.visited.append(node)
    s.best_depth[node] = depth
    s.expanded += 1
    s.max_frontier = max(s.max_frontier, len(s.path))
    s.trace.append(
        SearchStep(
            expanded=node,
            frontier=list(s.path),
            visited=list(s.visited),
            path=list(s.path),  # root -> current node is the active search path
            depth_limit=s.limit,
        )
    )
    if node == goal:
        return True
    if depth < s.limit:
        for nid, _ in graph.neighbors(node):
            if nid in s.path:  # would form a cycle with the active path
                continue
            if s.best_depth.get(nid, depth + 2) <= depth + 1:  # reached as shallow already
                continue
            s.parent[nid] = node
            if _dls(graph, nid, depth + 1, goal, s):
                return True
    s.path.pop()
    return False


def ids(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    """Iterative deepening: a depth-limited DFS whose limit grows 0, 1, 2, ...
    until the goal is found. Each iteration starts fresh (so shallow nodes are
    re-expanded every round), which is what lets IDS run in DFS-sized memory
    while still returning a fewest-hop path, like BFS.
    """
    trace: list[SearchStep] = []
    nodes_expanded = 0
    max_frontier = 0
    found = False
    path: list[str] = []

    for limit in range(len(graph.nodes)):
        s = _IdsState(start, limit)
        found = _dls(graph, start, 0, goal, s)
        trace.extend(s.trace)
        nodes_expanded += s.expanded
        max_frontier = max(max_frontier, s.max_frontier)
        if found:
            path = reconstruct_path(s.parent, goal)
            break

    return SearchResult(
        algorithm="ids",
        start=start,
        goal=goal,
        found=found,
        path=path,
        total_distance_m=round(path_distance(graph, path), 1),
        nodes_expanded=nodes_expanded,
        max_frontier_size=max_frontier,
        trace=trace,
    )
