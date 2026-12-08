"""Shared result/trace types. Every algorithm returns a SearchResult so the
frontend can animate the trace and compare metrics uniformly."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field


@dataclass
class SearchStep:
    """One expansion of the search, recorded for step-by-step visualization."""

    expanded: str
    frontier: list[str]
    visited: list[str]
    depth_limit: int | None = None  # used by IDS to show which iteration we're in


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

    def to_dict(self) -> dict:
        return asdict(self)
