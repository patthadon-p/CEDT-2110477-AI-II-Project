import struct

import pytest
from fastapi.testclient import TestClient

from chula_map.app import STATIC_DIR, app
from chula_map.graph import CampusGraph, Edge, Node


@pytest.fixture
def tiny_graph() -> CampusGraph:
    nodes = [Node("A", "path", 0, 0), Node("B", "path", 100, 0), Node("C", "path", 100, 100)]
    edges = [Edge("A", "B", "walk", 120.0), Edge("B", "C", "walk", 130.0)]
    return CampusGraph(nodes, edges, meters_per_unit=1.2)


@pytest.fixture(scope="module")
def campus() -> CampusGraph:
    return CampusGraph.from_json()


def test_neighbors_are_undirected_and_sorted(tiny_graph: CampusGraph) -> None:
    assert tiny_graph.neighbors("B") == [("A", 120.0), ("C", 130.0)]
    assert tiny_graph.neighbors("A") == [("B", 120.0)]


def test_unknown_node_in_edge_raises() -> None:
    with pytest.raises(ValueError):
        CampusGraph([Node("A", "path", 0, 0)], [Edge("A", "Z", "walk", 1.0)])


def test_campus_edges_never_shorter_than_straight_line(campus: CampusGraph) -> None:
    """Required for the straight-line heuristic to be admissible (A* optimality)."""
    too_short = [
        (e.source, e.target)
        for e in campus.edges
        if e.distance_m < campus.straight_line_m(e.source, e.target)
    ]
    assert too_short == []


def test_campus_graph_is_connected(campus: CampusGraph) -> None:
    start = next(iter(campus.nodes))
    seen, stack = {start}, [start]
    while stack:
        for nxt, _ in campus.neighbors(stack.pop()):
            if nxt not in seen:
                seen.add(nxt)
                stack.append(nxt)
    assert seen == set(campus.nodes)


def test_every_building_has_entrance_node(campus: CampusGraph) -> None:
    for b in campus.raw["buildings"]:
        assert campus.nodes[b["entranceNodeId"]].building_id == b["id"]
        assert len(campus.neighbors(b["entranceNodeId"])) == 1


def test_background_image_matches_meta_size(campus: CampusGraph) -> None:
    """Coordinates are pixels of this image, so its size must match meta."""
    meta = campus.raw["meta"]
    image = STATIC_DIR / meta["image"]
    header = image.read_bytes()[:24]
    assert header[:8] == b"\x89PNG\r\n\x1a\n"
    width, height = struct.unpack(">II", header[16:24])
    assert (width, height) == (meta["imageWidth"], meta["imageHeight"])


def test_all_nodes_lie_on_background_image(campus: CampusGraph) -> None:
    meta = campus.raw["meta"]
    x0, y0 = meta["imageOffsetX"], meta["imageOffsetY"]
    x1, y1 = x0 + meta["imageWidth"], y0 + meta["imageHeight"]
    outside = [n.id for n in campus.nodes.values() if not (x0 <= n.x <= x1 and y0 <= n.y <= y1)]
    assert outside == []


def test_api_endpoints() -> None:
    client = TestClient(app)
    assert client.get("/api/health").json() == {"status": "ok"}
    body = client.get("/api/map").json()
    assert {"meta", "categories", "buildings", "roads", "nodes", "edges"} <= set(body)
    assert client.get("/").status_code == 200
    assert client.get(f"/{body['meta']['image']}").headers["content-type"] == "image/png"
