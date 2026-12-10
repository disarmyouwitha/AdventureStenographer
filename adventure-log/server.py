"""Compatibility launcher for the existing local Stenographer app."""

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from stenographer.web.server import main

if __name__ == "__main__":
    main(local_worker_default=True)
