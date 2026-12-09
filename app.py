"""Vercel entrypoint.

Vercel looks for a FastAPI instance named `app` in a root-level `app.py`. The
real app lives in the `src/` package `chula_map`, so put `src/` first on the
import path (whether or not the project was installed as a package) and
re-export it. Locally, keep using `uvicorn chula_map.app:app`.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from chula_map.app import app  # noqa: E402

__all__ = ["app"]
