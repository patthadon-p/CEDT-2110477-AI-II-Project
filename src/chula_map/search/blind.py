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
    FringeEntry,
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

        # Pop order: a queue pops from the front, a stack from the top (the end).
        order = reversed(frontier) if lifo else frontier
        trace.append(
            SearchStep(
                expanded=node,
                frontier=[FringeEntry(n) for n in order],
                visited=list(visited),
                path=reconstruct_path(parent, node),
                expanded_entry=FringeEntry(node),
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


def _depth_limited(
    graph: CampusGraph, start: str, goal: str, limit: int
) -> tuple[list[SearchStep], list[str] | None, int]:
    """One IDS iteration: depth-limited DFS with an explicit LIFO stack.

    Each stack entry carries its own path, so the fringe shows exactly the nodes
    still waiting (with their depth), as a hand-worked DLS does. Cycles are cut
    against the entry's path, and `best_depth` skips pushing a node already
    pushed at an equal or shallower depth this round. That avoids enumerating
    every route while keeping the fewest-hop guarantee.
    """
    stack: list[tuple[str, int, list[str]]] = [(start, 0, [start])]
    best_depth = {start: 0}
    visited: list[str] = []
    trace: list[SearchStep] = []
    max_frontier = 1

    while stack:
        node, depth, path = stack.pop()
        visited.append(node)
        if node != goal and depth < limit:
            # Push in reverse so the smallest id ends up on top and pops first.
            for nid, _ in reversed(graph.neighbors(node)):
                if nid in path or best_depth.get(nid, depth + 2) <= depth + 1:
                    continue
                best_depth[nid] = depth + 1
                stack.append((nid, depth + 1, [*path, nid]))
        trace.append(
            SearchStep(
                expanded=node,
                frontier=[FringeEntry(n, depth=d) for n, d, _ in reversed(stack)],
                visited=list(visited),
                path=path,
                depth_limit=limit,
                expanded_entry=FringeEntry(node, depth=depth),
            )
        )
        max_frontier = max(max_frontier, len(stack))
        if node == goal:
            return trace, path, max_frontier
    return trace, None, max_frontier


def ids(graph: CampusGraph, start: str, goal: str) -> SearchResult:
    """Iterative deepening: a depth-limited DFS whose limit grows 0, 1, 2, ...
    until the goal is found. Each iteration starts fresh (so shallow nodes are
    re-expanded every round), which is how IDS keeps a DFS-sized fringe while
    still returning a fewest-hop path, like BFS.
    """
    trace: list[SearchStep] = []
    max_frontier = 0
    path: list[str] = []

    for limit in range(len(graph.nodes)):
        steps, found_path, frontier_peak = _depth_limited(graph, start, goal, limit)
        trace.extend(steps)
        max_frontier = max(max_frontier, frontier_peak)
        if found_path is not None:
            path = found_path
            break

    return SearchResult(
        algorithm="ids",
        start=start,
        goal=goal,
        found=bool(path),
        path=path,
        total_distance_m=round(path_distance(graph, path), 1),
        nodes_expanded=len(trace),
        max_frontier_size=max_frontier,
        trace=trace,
    )
