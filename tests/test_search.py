"""Behavioral tests for the six search algorithms.

We assert what a user of the search sees: a valid connected path, the right
optimality guarantees per algorithm, and a trace the frontend can replay. UCS
and A* optimality is checked against an independent Dijkstra baseline rather
than against each other, so a shared bug can't hide.
"""

from __future__ import annotations

import heapq

import pytest
from fastapi.testclient import TestClient

from chula_map import search
from chula_map.app import app
from chula_map.graph import CampusGraph, Edge, Node

OPTIMAL_COST = {"ucs", "astar"}  # algorithms that must return the cheapest path
OPTIMAL_HOPS = {"bfs", "ids"}  # algorithms that must return the fewest-edge path


@pytest.fixture
def line_graph() -> CampusGraph:
    """b-S - n1 - n2 - n3 - b-G, with a long shortcut edge the detour beats."""
    nodes = [
        Node("b-S", "building", 0, 0, building_id="S"),
        Node("n1", "path", 10, 0),
        Node("n2", "path", 20, 0),
        Node("n3", "path", 30, 0),
        Node("b-G", "building", 40, 0, building_id="G"),
    ]
    edges = [
        Edge("b-S", "n1", "entrance", 10),
        Edge("n1", "n2", "walk", 10),
        Edge("n2", "n3", "walk", 10),
        Edge("n3", "b-G", "entrance", 10),
        Edge("n1", "n3", "walk", 100),  # a shortcut in hops, but far more costly
    ]
    return CampusGraph(nodes, edges, meters_per_unit=1.0)


@pytest.fixture(scope="module")
def campus() -> CampusGraph:
    return CampusGraph.from_json()


def dijkstra_cost(graph: CampusGraph, start: str, goal: str) -> float:
    """Independent shortest-path cost, to check UCS/A* optimality."""
    dist = {start: 0.0}
    pq = [(0.0, start)]
    while pq:
        d, node = heapq.heappop(pq)
        if node == goal:
            return d
        if d > dist.get(node, float("inf")):
            continue
        for nid, w in graph.neighbors(node):
            nd = d + w
            if nd < dist.get(nid, float("inf")):
                dist[nid] = nd
                heapq.heappush(pq, (nd, nid))
    return dist.get(goal, float("inf"))


def bfs_hop_count(graph: CampusGraph, start: str, goal: str) -> int:
    """Independent fewest-edge distance, to check BFS/IDS optimality."""
    from collections import deque

    seen = {start}
    q = deque([(start, 0)])
    while q:
        node, hops = q.popleft()
        if node == goal:
            return hops
        for nid, _ in graph.neighbors(node):
            if nid not in seen:
                seen.add(nid)
                q.append((nid, hops + 1))
    return -1


def assert_valid_path(
    graph: CampusGraph, result: search.SearchResult, start: str, goal: str
) -> None:
    assert result.found
    assert result.path[0] == start
    assert result.path[-1] == goal
    for a, b in zip(result.path, result.path[1:], strict=False):
        assert b in dict(graph.neighbors(a)), f"{a}->{b} is not an edge"


# --- Registry ------------------------------------------------------------


def test_catalog_lists_six_algorithms_by_category() -> None:
    catalog = search.algorithm_catalog()
    assert [a["key"] for a in catalog] == ["bfs", "dfs", "ids", "ucs", "astar", "greedy"]
    blind = {a["key"] for a in catalog if a["category"] == "blind"}
    informed = {a["key"] for a in catalog if a["category"] == "informed"}
    assert blind == {"bfs", "dfs", "ids"}
    assert informed == {"ucs", "astar", "greedy"}


def test_catalog_describes_each_fringe() -> None:
    fringe = {a["key"]: (a["fringe"], a["priority"]) for a in search.algorithm_catalog()}
    assert fringe == {
        "bfs": ("queue", None),
        "dfs": ("stack", None),
        "ids": ("stack", None),
        "ucs": ("priority", "g"),
        "astar": ("priority", "f"),
        "greedy": ("priority", "h"),
    }


# --- Correctness on a graph with a known answer --------------------------


def test_line_graph_all_find_the_goal(line_graph: CampusGraph) -> None:
    for key in search.ALGORITHMS:
        result = search.run(line_graph, key, "S", "G")
        assert_valid_path(line_graph, result, "b-S", "b-G")


def test_line_graph_cost_optimal_take_the_detour(line_graph: CampusGraph) -> None:
    # Cheapest route avoids the 100-cost shortcut: S-n1-n2-n3-G == 40.
    for key in OPTIMAL_COST:
        result = search.run(line_graph, key, "S", "G")
        assert result.total_distance_m == pytest.approx(40.0)
        assert result.path == ["b-S", "n1", "n2", "n3", "b-G"]


def test_line_graph_hop_optimal_take_the_shortcut(line_graph: CampusGraph) -> None:
    # Fewest edges uses the shortcut: S-n1-n3-G == 3 hops.
    for key in OPTIMAL_HOPS:
        result = search.run(line_graph, key, "S", "G")
        assert len(result.path) - 1 == 3


# --- Correctness on the real campus graph --------------------------------

PAIRS = [("A1", "A32"), ("A6", "C97"), ("A18", "B72"), ("B47", "C63")]


@pytest.mark.parametrize(("start", "goal"), PAIRS)
def test_campus_all_algorithms_return_valid_paths(
    campus: CampusGraph, start: str, goal: str
) -> None:
    for key in search.ALGORITHMS:
        result = search.run(campus, key, start, goal)
        assert_valid_path(campus, result, f"b-{start}", f"b-{goal}")


@pytest.mark.parametrize(("start", "goal"), PAIRS)
def test_campus_ucs_and_astar_are_cost_optimal(campus: CampusGraph, start: str, goal: str) -> None:
    best = dijkstra_cost(campus, f"b-{start}", f"b-{goal}")
    for key in OPTIMAL_COST:
        result = search.run(campus, key, start, goal)
        assert result.total_distance_m == pytest.approx(best, abs=0.05)


@pytest.mark.parametrize(("start", "goal"), PAIRS)
def test_campus_bfs_and_ids_are_hop_optimal(campus: CampusGraph, start: str, goal: str) -> None:
    best = bfs_hop_count(campus, f"b-{start}", f"b-{goal}")
    for key in OPTIMAL_HOPS:
        result = search.run(campus, key, start, goal)
        assert len(result.path) - 1 == best


@pytest.mark.parametrize(("start", "goal"), PAIRS)
def test_campus_astar_expands_no_more_than_ucs(campus: CampusGraph, start: str, goal: str) -> None:
    # An admissible heuristic can only help: A* never expands more than UCS.
    ucs = search.run(campus, "ucs", start, goal)
    astar = search.run(campus, "astar", start, goal)
    assert astar.nodes_expanded <= ucs.nodes_expanded


# --- Trace / metric invariants the frontend relies on --------------------


@pytest.mark.parametrize("key", list(search.ALGORITHMS))
def test_trace_is_replayable(campus: CampusGraph, key: str) -> None:
    result = search.run(campus, key, "A1", "A32")
    assert result.trace, "every run records at least one step"
    assert result.trace[0].expanded == "b-A1"
    assert result.trace[-1].expanded == "b-A32"
    assert all(step.expanded in campus.nodes for step in result.trace)
    assert result.max_frontier_size >= 1
    # Every step carries the current solution: start -> the node just expanded.
    for step in result.trace:
        assert step.path[0] == "b-A1"
        assert step.path[-1] == step.expanded
    # The final step's current solution is the result's path.
    assert result.trace[-1].path == result.path
    # total_distance_m is consistent with the returned path
    steps = zip(result.path, result.path[1:], strict=False)
    recomputed = sum(campus.edge_cost(a, b) for a, b in steps)
    assert result.total_distance_m == pytest.approx(recomputed, abs=0.05)


def test_ids_trace_marks_the_depth_limit(campus: CampusGraph) -> None:
    result = search.run(campus, "ids", "A1", "A32")
    limits = {step.depth_limit for step in result.trace}
    assert None not in limits  # IDS always tags its iteration
    assert min(limits) == 0 and max(limits) >= 1  # the limit grows across iterations


@pytest.mark.parametrize("key", list(search.ALGORITHMS))
@pytest.mark.parametrize(("start", "goal"), PAIRS)
def test_frontier_is_listed_in_pop_order(
    campus: CampusGraph, key: str, start: str, goal: str
) -> None:
    # The fringe strip shows frontier[0] as "next out", so it must be what pops next.
    trace = search.run(campus, key, start, goal).trace
    for step, nxt in zip(trace, trace[1:], strict=False):
        if step.frontier:
            assert nxt.expanded == step.frontier[0].id
        assert step.expanded_entry is not None and step.expanded_entry.id == step.expanded


@pytest.mark.parametrize("key", ["ucs", "astar", "greedy"])
def test_informed_fringe_carries_g_h_f_sorted_by_priority(campus: CampusGraph, key: str) -> None:
    priority = search.ALGORITHMS[key].priority
    for step in search.run(campus, key, "A6", "C97").trace:
        for e in [step.expanded_entry, *step.frontier]:
            assert e.g is not None and e.h is not None and e.f is not None
            assert e.f == pytest.approx(e.g + e.h, abs=0.11)
            assert e.h == pytest.approx(campus.heuristic(e.id, "b-C97"), abs=0.05)
        values = [getattr(e, priority) for e in step.frontier]
        assert values == sorted(values)


@pytest.mark.parametrize("key", ["bfs", "dfs", "ids"])
def test_blind_fringe_has_no_costs(campus: CampusGraph, key: str) -> None:
    for step in search.run(campus, key, "A1", "A32").trace:
        assert all(e.g is None and e.h is None and e.f is None for e in step.frontier)


def test_ids_fringe_is_a_depth_limited_stack(campus: CampusGraph) -> None:
    result = search.run(campus, "ids", "A1", "A32")
    for step in result.trace:
        assert step.expanded_entry.depth == len(step.path) - 1
        assert all(0 < e.depth <= step.depth_limit for e in step.frontier)
    # Each new iteration restarts from the start with an empty history.
    restarts = [
        b
        for a, b in zip(result.trace, result.trace[1:], strict=False)
        if b.depth_limit != a.depth_limit
    ]
    assert restarts and all(step.expanded == "b-A1" and step.path == ["b-A1"] for step in restarts)


@pytest.mark.parametrize("key", list(search.ALGORITHMS))
def test_runs_are_deterministic(campus: CampusGraph, key: str) -> None:
    a = search.run(campus, key, "A6", "C97")
    b = search.run(campus, key, "A6", "C97")
    assert a.path == b.path
    assert len(a.trace) == len(b.trace)


# --- API boundary --------------------------------------------------------


def test_api_algorithms_lists_catalog() -> None:
    client = TestClient(app)
    body = client.get("/api/algorithms").json()
    assert [a["key"] for a in body] == ["bfs", "dfs", "ids", "ucs", "astar", "greedy"]
    assert {a["key"]: a["priority"] for a in body}["astar"] == "f"


def test_api_search_returns_trace_and_comparison() -> None:
    client = TestClient(app)
    body = client.get("/api/search", params={"start": "A1", "goal": "A32", "algo": "astar"}).json()
    assert body["result"]["algorithm"] == "astar"
    assert body["result"]["trace"], "selected algorithm ships its trace"
    assert len(body["comparison"]) == 6
    assert all("trace" not in row for row in body["comparison"]), "comparison rows are trace-free"
    first = body["result"]["trace"][1]["frontier"][0]
    assert set(first) == {"id", "g", "h", "f"}, "informed blocks ship g/h/f, no null depth"
    assert "visited" not in body["result"]["trace"][0], "visited is rebuilt by the frontend"


# Vercel Functions reject non-streamed response bodies over 4.5 MB. /api/search
# streams, and the trace is kept slim so even the longest IDS run (between the
# farthest buildings, ~9,300 steps) stays under that limit anyway.
VERCEL_RESPONSE_LIMIT = 4_500_000


def test_api_search_streams_and_fits_the_vercel_response_limit() -> None:
    client = TestClient(app)
    resp = client.get("/api/search", params={"start": "B91", "goal": "A51", "algo": "ids"})
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/json"
    assert "content-length" not in resp.headers, "the reply is streamed"
    assert len(resp.content) < VERCEL_RESPONSE_LIMIT, f"{len(resp.content) / 1e6:.1f} MB"
    assert resp.json()["result"]["found"]


def test_blind_fringe_blocks_carry_only_what_they_use() -> None:
    client = TestClient(app)
    trace = client.get("/api/search", params={"start": "A1", "goal": "A32", "algo": "bfs"}).json()[
        "result"
    ]["trace"]
    assert all(set(e) == {"id"} for step in trace for e in step["frontier"])
    ids = client.get("/api/search", params={"start": "A1", "goal": "A32", "algo": "ids"}).json()[
        "result"
    ]["trace"]
    assert all(set(e) == {"id", "depth"} for step in ids for e in step["frontier"])


def test_api_search_rejects_unknown_inputs() -> None:
    client = TestClient(app)

    def status(**params: str) -> int:
        return client.get("/api/search", params=params).status_code

    assert status(start="A1", goal="A32", algo="nope") == 404
    assert status(start="ZZ", goal="A32", algo="bfs") == 404
    assert status(start="A1", goal="ZZ", algo="bfs") == 404
