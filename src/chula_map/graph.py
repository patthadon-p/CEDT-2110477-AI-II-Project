"""Campus graph loaded from data/cu-map.json.

The search graph contains every node (building entrances, path junctions, gates,
transit stations); buildings are leaf nodes attached to the walkway network by a
single `entrance` edge. Coordinates are source-image pixels (x east, y south);
multiply by `meters_per_unit` to get meters.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

DEFAULT_DATA_PATH = Path(__file__).resolve().parents[2] / "data" / "cu-map.json"


@dataclass(frozen=True)
class Node:
    id: str
    type: str  # "building" | "path" | "gate" | "transit"
    x: float
    y: float
    name: str | None = None
    building_id: str | None = None


@dataclass(frozen=True)
class Edge:
    source: str
    target: str
    kind: str  # "walk" | "entrance" | "crossing"
    distance_m: float


class CampusGraph:
    """Undirected weighted graph. Neighbor order is deterministic (sorted by id)."""

    def __init__(self, nodes: list[Node], edges: list[Edge], meters_per_unit: float = 1.0) -> None:
        self.nodes: dict[str, Node] = {n.id: n for n in nodes}
        self.edges = edges
        self.meters_per_unit = meters_per_unit
        self._adj: dict[str, dict[str, float]] = {n_id: {} for n_id in self.nodes}
        for e in edges:
            if e.source not in self.nodes or e.target not in self.nodes:
                raise ValueError(f"Edge references unknown node: {e.source} -> {e.target}")
            self._adj[e.source][e.target] = e.distance_m
            self._adj[e.target][e.source] = e.distance_m
        self.raw: dict = {}

    def neighbors(self, node_id: str) -> list[tuple[str, float]]:
        return sorted(self._adj[node_id].items())

    def edge_cost(self, a_id: str, b_id: str) -> float:
        """Distance in meters of the edge between two adjacent nodes."""
        return self._adj[a_id][b_id]

    def straight_line_m(self, a_id: str, b_id: str) -> float:
        a, b = self.nodes[a_id], self.nodes[b_id]
        return math.dist((a.x, a.y), (b.x, b.y)) * self.meters_per_unit

    def heuristic(self, node_id: str, goal_id: str) -> float:
        """Straight-line distance; admissible because every edge's distance_m >= it."""
        return self.straight_line_m(node_id, goal_id)

    def building_node_id(self, building_id: str) -> str:
        return f"b-{building_id}"

    @classmethod
    def from_json(cls, path: Path = DEFAULT_DATA_PATH) -> CampusGraph:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        nodes = [
            Node(
                id=n["id"],
                type=n["type"],
                x=n["x"],
                y=n["y"],
                name=n.get("name"),
                building_id=n.get("buildingId"),
            )
            for n in data["nodes"]
        ]
        edges = [Edge(e["from"], e["to"], e["kind"], e["distanceM"]) for e in data["edges"]]
        graph = cls(nodes, edges, meters_per_unit=data["meta"]["metersPerUnit"])
        graph.raw = data
        return graph
